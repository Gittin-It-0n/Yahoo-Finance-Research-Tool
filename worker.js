// Only the endpoints the app actually calls.
const YAHOO_PREFIX_PATHS = ["/v8/finance/chart/", "/v10/finance/quoteSummary/", "/v7/finance/options/"];
const YAHOO_EXACT_PATHS = ["/v1/finance/search"];
const ALLOWED = {
  "query1.finance.yahoo.com": { prefixes: YAHOO_PREFIX_PATHS, exact: YAHOO_EXACT_PATHS },
  "query2.finance.yahoo.com": { prefixes: YAHOO_PREFIX_PATHS, exact: YAHOO_EXACT_PATHS },
  "api.gdeltproject.org": { prefixes: [], exact: ["/api/v2/doc/doc"] }
};
const TIMEOUT_MS = 12000; // the app gives up at 15s
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB cap against memory exhaustion

// https only, default port, no userinfo, allow-listed host+path, no encoded traversal sequences.
export function isAllowed(u) {
  if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
  if (!Object.hasOwn(ALLOWED, u.hostname)) return false;
  if (/%2e|%2f|%5c/i.test(u.pathname)) return false;
  const rules = ALLOWED[u.hostname];
  return rules.exact.includes(u.pathname) || rules.prefixes.some((p) => u.pathname.startsWith(p));
}

const needsCrumb = (u) =>
  u.hostname.endsWith(".finance.yahoo.com") &&
  (u.pathname.startsWith("/v10/finance/quoteSummary/") || u.pathname.startsWith("/v7/finance/options/"));

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

// In-memory cache + single-flight promise (persists across warm Worker invocations)
let cachedAuth = { cookie: "", crumb: "", expiresAt: 0 };
let authInFlight = null;

function resolveCorsOrigin(request, env = {}) {
  const raw = String(env.ALLOWED_ORIGINS || "").trim();
  if (!raw || raw === "*") return { origin: "*", vary: false };
  const allowed = raw.split(",").map((s) => s.trim()).filter(Boolean);
  const reqOrigin = request.headers.get("Origin") || "";
  if (allowed.includes(reqOrigin)) return { origin: reqOrigin, vary: true };
  return { origin: "null", vary: true };
}

function corsHeaders(request, env = {}, extra = {}) {
  const { origin, vary } = resolveCorsOrigin(request, env);
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, X-Proxy-Key",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "no-store",
    ...extra
  };
  if (vary) headers["Vary"] = "Origin";
  return headers;
}

function jsonError(request, env, status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: corsHeaders(request, env, { "Content-Type": "application/json; charset=utf-8" })
  });
}

// Constant-time comparison via SHA-256 digests so secret length is not leaked.
async function timingSafeStringEqual(a, b) {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b)))
  ]);
  const va = new Uint8Array(da);
  const vb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

function extractCookies(resp) {
  const list = typeof resp.headers.getSetCookie === "function" ? resp.headers.getSetCookie() : [];
  return list.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
}

async function fetchFreshYahooAuth() {
  const now = Date.now();
  // 1. Grab session cookie from fc.yahoo.com
  const initResp = await fetch("https://fc.yahoo.com", {
    headers: { "User-Agent": UA },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const cookie = extractCookies(initResp);
  if (!cookie) {
    throw new Error("Failed to obtain Yahoo session cookie");
  }

  // 2. Exchange cookie for crumb
  const crumbResp = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
    headers: {
      "User-Agent": UA,
      "Cookie": cookie,
      "Accept": "text/plain"
    },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!crumbResp.ok) {
    throw new Error(`Failed to fetch Yahoo crumb (HTTP ${crumbResp.status})`);
  }
  const crumb = (await crumbResp.text()).trim();
  // Do not cache an empty reply or an error page as the crumb.
  if (!crumb || crumb.length > 64 || /[\s<{]/.test(crumb)) {
    throw new Error("Yahoo returned an invalid crumb");
  }

  cachedAuth = {
    cookie,
    crumb,
    expiresAt: now + 20 * 60 * 1000 // cache for 20 minutes
  };
  return cachedAuth;
}

async function getYahooAuth(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedAuth.crumb && cachedAuth.cookie && now < cachedAuth.expiresAt) {
    return cachedAuth;
  }
  if (forceRefresh) {
    cachedAuth = { cookie: "", crumb: "", expiresAt: 0 };
  }
  if (!authInFlight) {
    authInFlight = fetchFreshYahooAuth().finally(() => {
      authInFlight = null;
    });
  }
  return authInFlight;
}

async function readBoundedText(resp, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(resp.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error("Upstream response exceeded size limit");
  }
  if (!resp.body) return await resp.text();
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Upstream response exceeded size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

async function fetchUpstream(targetUrl, forceAuthRefresh = false) {
  let u = new URL(targetUrl);
  // Follow redirects by hand so they cannot leave the allow-list.
  for (let hop = 0; hop < 4; hop++) {
    const headers = { "User-Agent": UA, "Accept": "application/json" };
    if (needsCrumb(u)) {
      const auth = await getYahooAuth(forceAuthRefresh && hop === 0);
      u.searchParams.set("crumb", auth.crumb);
      headers["Cookie"] = auth.cookie;
    }
    const resp = await fetch(u.toString(), { headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const location = resp.status >= 300 && resp.status < 400 && resp.headers.get("location");
    if (!location) return resp;
    u = new URL(location, u);
    if (!isAllowed(u)) throw new Error("Upstream redirected outside the allow-list");
  }
  throw new Error("Too many upstream redirects");
}

export default {
  async fetch(request, env = {}) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (request.method !== "GET") return jsonError(request, env, 405, "Only GET is supported");

    const reqUrl = new URL(request.url);

    // Optional: set a PROXY_KEY secret (prefer X-Proxy-Key header; ?key= kept for backwards compatibility).
    if (env.PROXY_KEY) {
      const supplied = request.headers.get("X-Proxy-Key") || reqUrl.searchParams.get("key") || "";
      if (!supplied || !(await timingSafeStringEqual(supplied, env.PROXY_KEY))) {
        return jsonError(request, env, 401, "Missing or wrong key");
      }
    }

    const target = reqUrl.searchParams.get("url");
    if (!target) return jsonError(request, env, 400, "Missing ?url= parameter");

    let parsedTarget;
    try {
      parsedTarget = new URL(target);
    } catch {
      return jsonError(request, env, 400, "Invalid target URL");
    }
    if (!isAllowed(parsedTarget)) {
      return jsonError(request, env, 403, `Target not allowed: ${parsedTarget.protocol}//${parsedTarget.host}${parsedTarget.pathname}`);
    }

    try {
      let upstream = await fetchUpstream(target, false);

      // If Yahoo rejected a stale crumb/cookie, refresh once and retry
      if (needsCrumb(parsedTarget) && (upstream.status === 401 || upstream.status === 403)) {
        upstream = await fetchUpstream(target, true);
      }

      const body = await readBoundedText(upstream);
      const upstreamCt = (upstream.headers.get("content-type") || "").toLowerCase();
      // Never serve active HTML from the Worker origin even if upstream returns an HTML error page.
      const safeCt = upstreamCt.includes("json")
        ? "application/json; charset=utf-8"
        : "text/plain; charset=utf-8";

      return new Response(body, {
        status: upstream.status,
        headers: corsHeaders(request, env, { "Content-Type": safeCt })
      });
    } catch (err) {
      // Never echo the crumb back to the caller.
      return jsonError(request, env, 502, String(err.message).replace(/crumb=[^&\s]+/g, "crumb=***"));
    }
  }
};

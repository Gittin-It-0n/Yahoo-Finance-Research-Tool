// Only the endpoints the app actually calls.
const YAHOO_PATHS = ["/v8/finance/chart/", "/v10/finance/quoteSummary/", "/v7/finance/options/", "/v1/finance/search"];
const ALLOWED = {
  "query1.finance.yahoo.com": YAHOO_PATHS,
  "query2.finance.yahoo.com": YAHOO_PATHS,
  "api.gdeltproject.org": ["/api/v2/doc/doc"]
};
const TIMEOUT_MS = 12000; // the app gives up at 15s

// https only, so the Yahoo cookie is never sent in clear text.
function isAllowed(u) {
  return u.protocol === "https:" && !u.port && Object.hasOwn(ALLOWED, u.hostname) &&
    ALLOWED[u.hostname].some((p) => u.pathname.startsWith(p));
}

const needsCrumb = (u) =>
  u.hostname.endsWith(".finance.yahoo.com") &&
  (u.pathname.startsWith("/v10/finance/quoteSummary/") || u.pathname.startsWith("/v7/finance/options/"));

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

// In-memory cache (persists across warm Worker invocations)
let cachedAuth = { cookie: "", crumb: "", expiresAt: 0 };

function jsonError(status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: corsHeaders({ "Content-Type": "application/json" })
  });
}

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    ...extra
  };
}

async function getYahooAuth(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedAuth.crumb && cachedAuth.cookie && now < cachedAuth.expiresAt) {
    return cachedAuth;
  }

  // 1. Grab session cookie from fc.yahoo.com
  const initResp = await fetch("https://fc.yahoo.com", {
    headers: { "User-Agent": UA },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const rawSetCookie = initResp.headers.get("set-cookie") || "";
  const cookie = rawSetCookie
    .split(/,(?=\s*[A-Za-z0-9_-]+=)/)
    .map((part) => part.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");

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

async function fetchUpstream(targetUrl, forceAuthRefresh = false) {
  let u = new URL(targetUrl);
  // Follow redirects by hand so they cannot leave the allow-list.
  for (let hop = 0; hop < 4; hop++) {
    const headers = { "User-Agent": UA, "Accept": "application/json" };
    if (needsCrumb(u)) {
      const auth = await getYahooAuth(forceAuthRefresh);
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
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (request.method !== "GET") return jsonError(405, "Only GET is supported");

    const reqUrl = new URL(request.url);

    // Optional: set a PROXY_KEY secret to require ?key=... on every request.
    if (env.PROXY_KEY && reqUrl.searchParams.get("key") !== env.PROXY_KEY) {
      return jsonError(401, "Missing or wrong key");
    }

    const target = reqUrl.searchParams.get("url");
    if (!target) return jsonError(400, "Missing ?url= parameter");

    let parsedTarget;
    try {
      parsedTarget = new URL(target);
    } catch {
      return jsonError(400, "Invalid target URL");
    }
    if (!isAllowed(parsedTarget)) {
      return jsonError(403, `Target not allowed: ${parsedTarget.protocol}//${parsedTarget.host}${parsedTarget.pathname}`);
    }

    try {
      let upstream = await fetchUpstream(target, false);

      // If Yahoo rejected a stale crumb/cookie, refresh once and retry
      if (needsCrumb(parsedTarget) && (upstream.status === 401 || upstream.status === 403)) {
        upstream = await fetchUpstream(target, true);
      }

      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: corsHeaders({
          "Content-Type": upstream.headers.get("content-type") || "application/json",
          "X-Content-Type-Options": "nosniff"
        })
      });
    } catch (err) {
      // Never echo the crumb back to the caller.
      return jsonError(502, String(err.message).replace(/crumb=[^&\s]+/g, "crumb=***"));
    }
  }
};

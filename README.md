## How It Works
YF Research Engine is a standalone browser app that builds a multi-horizon research report for any US-listed ticker, with no server of its own
— it routes through a Cloudflare Worker proxy and several public data endpoints.
### Data pipeline Live Fetch fans out across four upstreams, each with its own pacing bucket so rate limits stay predictable:
  - **Yahoo Finance**
    — `v8/finance/chart` (1y daily OHLC), `v10/finance/quoteSummary` (fundamentals, often crumb-gated in browsers), and `v7/finance/options` (front-expiry chain, skipped to the next expiry 5+ days out when the nearest is too close to expiry for meaningful IV).
  - **GDELT 2.0 Doc API**
    — three targeted queries per ticker (geopolitical, legal/governance, supply-chain/quantum), spaced 5.5s apart, de-duplicated against the Yahoo news feed. - **Finnhub (optional)** — a free API key fills balance-sheet and valuation fields that Yahoo's browser endpoint refuses to serve without server-side crumb auth; the key lives only in `localStorage`.
  - **Ollama (optional)**
    — a local LLM can classify headlines instead of the built-in heuristic; if the call fails, the heuristic takes over silently.
### Proxy cascade Yahoo blocks most cross-origin browser requests. The app keeps an ordered list of routes and fails over automatically:
1. Your Cloudflare Worker proxy (default: `yf-proxy.robert-dinero.workers.dev`), which handles Yahoo's cookie + crumb handshake server-side.
2. If that field is cleared, an auto-cascade of public CORS proxies (allorigins, codetabs, corsproxy.io) with rotation starting from the last one that worked. Every candidate gets up to two retries with backoff on 429/5xx, and immediate failover on 401/403/404 or a network block, so a dead proxy doesn't stall a fetch
3.The Worker enforces a strict allow-list of upstream hosts (Yahoo Finance and GDELT only). All requests to disallowed domains are rejected with a 403 before any upstream fetch is attempted. CORS is currently open to all origins, which is a trade-off for a free-tier proxy.
### Headline classifier A negation-aware heuristic scores each headline as bullish, bearish, or neutral:
- Whole-word keyword matching against five thematic taxonomies (geopolitical conflict, critical minerals/supply chain, cryptography/quantum/cyber, leadership/governance/legal, macro rates/liquidity).
- Phrase-level bull/bear detection with clause splitting.
- Negation tokens (`not`, `no`, `avoids`, `clears`…) flip the score of the clause they sit in, so "avoids a lawsuit" reads as positive, not negative. When a local Ollama model is configured, it produces structured JSON (sentiment + themes + relevance) per headline and the heuristic is bypassed; missing or malformed LLM output falls back gracefully.
### Horizon synthesis The three outlooks (short / mid / long term) are simple rule-based composite scores
— not backtested, not investment advice:
- **Short (1d–4w):** above/below 20d SMA, net headline sentiment (only if 3+ directional headlines), elevated governance/geopolitical signal counts, and front-expiry put/call OI ratio.
- **Mid (1m–9m):** 50d SMA position, golden cross, quarterly revenue growth, and active supply-chain signals.
- **Long (1y–5y+):** current ratio, free cash flow, Debt/EBITDA, and net margin, with an explicit penalty for negative earnings. Each horizon also emits options-strategy notes derived from realized vs. implied volatility and the ATM spread.
---
## Security & Robustness Notes
This app is built assuming **every input is untrusted**: dropped files, pasted JSON, and anything coming back from a third-party API can be malformed, hostile, or just plain wrong.
- **Report normaliser (`reportShape`)** — every report, whether live-fetched, dropped, or pasted, is passed through a schema-driven normaliser that coerces each field to a known type (`Str`, `Num`, `Bool`, `Url`, currency codes) and drops anything that doesn't fit. The rendered view is a clean copy; the raw object is kept only for export.
- **Render rollback** — if `renderAll()` throws on the new view, the previous report is restored and re-rendered, so a bad file can never blank the page.
- **HTML escaping** — all dynamic values go through `esc()` before touching `innerHTML`; no user-controlled string is ever injected unescaped. - **Safe shell quoting**
— the CLI command builder quotes the ticker with `shellQuote()` (single-quote + `'\''` escaping) before it can be copy-pasted into a shell, and refuses to quote anything that fails the ticker regex.
- **URL validation** — the `Url()` normaliser only accepts `http://` / `https://` strings, so a crafted report can't ship a `javascript:` link into the headline anchors.
- **Request timeouts** — every `fetch` gets an `AbortController` with a 15s default (120s for Ollama), so a hung upstream can't wedge the UI.
- **No secrets in the browser** — Yahoo's cookie/crumb authentication lives in the Cloudflare Worker; the browser only ever talks to the proxy URL and to optional, user-supplied keys (Finnhub, Ollama) that stay in `localStorage` and never leave the machine.
- **Retry discipline** — retries are bounded (2 per route) with `Retry-After` respected, and non-retryable statuses (401/403/ 404, CORS blocks) fail over immediately instead of burning time.
- **Stale-result guard** — a `fetchSeq` counter means a slow Live Fetch that finishes after a new report was loaded simply discards itself instead of overwriting what you're looking at.

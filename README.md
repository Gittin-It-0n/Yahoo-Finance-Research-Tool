# Yahoo Finance Research Tool

Standalone equity research stage: a self-contained HTML viewer (`yf_research_app.0.2.3.html`), a hardened Python CLI (`yf_research.0.1.3.py`) that outputs strict RFC 8259 JSON for downstream analysis stages, and an optional Cloudflare Worker proxy (`worker.js`).

See `SETUP.md` for full cross-platform setup (`venv` and `pipx` on Linux, macOS, and Windows), local LLM substitution, CLI flags, exit codes, and the JSON output contract, and `requirements.txt` for `pip install -r requirements.txt`.

## How It Works

### Data Pipeline
Live Fetch and the Python CLI pull across four upstreams, each with its own pacing bucket:
- **Yahoo Finance** — `v8/finance/chart` (1y daily OHLC), `v10/finance/quoteSummary` (fundamentals), and `v7/finance/options` (front-expiry chain >= 5 DTE).
- **GDELT 2.0 Doc API** — three targeted queries per ticker (geopolitical, legal/governance, supply-chain/quantum), spaced 5.5s apart and deduplicated against Yahoo news.
- **Finnhub (optional, browser)** — free API key fills balance-sheet and valuation fields directly via browser CORS; stays in `localStorage`.
- **Local LLM (optional)** — Ollama (`/api/generate`) or any OpenAI-compatible local server (`/v1/chat/completions`, e.g., `llama-server`, LM Studio, vLLM) classifies up to 25 headlines into structured JSON; unindexed or failed calls fall back to the built-in heuristic (`llm:<MODEL_ID>+heuristic` when mixed).

### Proxy Cascade (Browser)
1. **Custom Cloudflare Worker (`worker.js`)** — paste into the Cloudflare Workers dashboard to handle Yahoo cookie + crumb auth server-side, with strict host/path allow-listing, encoded traversal rejection, single-flight auth coalescing, 5 MiB body cap, non-HTML `Content-Type` enforcement, and optional `PROXY_KEY` (`X-Proxy-Key` header) / `ALLOWED_ORIGINS`.
2. **Public Auto Proxy Cascade** — default fallback through `allorigins`, `codetabs`, and `corsproxy.io` (never receives `X-Proxy-Key`), with 2 bounded retries on 429/5xx and immediate failover on 401/403/404 or network blocks.

### Headline Classifier & Horizon Synthesis
- Negation-aware clause-splitting heuristic across five thematic taxonomies (geopolitical conflict, critical minerals/supply chain, cryptography/quantum/cyber, leadership/governance/legal, macro rates/liquidity).
- Rule-based short/mid/long-term composite scores — not backtested, not investment advice.

## Security & Robustness Notes
- **Strict CSP** in `yf_research_app.0.2.3.html` (`default-src 'none'`, `base-uri 'none'`, `form-action 'none'`; note that `connect-src` restricts plain-HTTP local LLM calls to `localhost`/`127.0.0.1` — use HTTPS for remote/LAN LLM hosts).
- **Report normaliser (`reportShape`)** and render rollback prevent malformed dropped/pasted JSON from blanking the page.
- **HTML escaping (`esc()`)** across all dynamic `innerHTML` sinks, `^https?://` validation on links, and `shellQuote()` on the CLI command builder.
- **Atomic RFC 8259 JSON output** (`allow_nan=False`, `mkstemp` + `fsync` + `os.replace`) and `crumb=` secret redaction across all CLI error/warning paths.

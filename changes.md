# Changelog

## 2026-12-14 — Security Hardening & Revision Sync (`0.1.3` / `0.2.3`)

### `yf_research.0.1.3.py` (from `yf_research.0.1.2.py`)
- Synced `SCRIPT_VERSION` and internal CLI/error strings to `0.1.3`; replaced hardcoded `AAPL` CLI examples with `<SYMBOL>`.
- Renamed `--ollama-model` / `--ollama-url` to `--llm-model` / `--llm-url` (`<MODEL_ID>` / `<BASE_URL>`) and added auto-routing for OpenAI-compatible `/v1/chat/completions` local servers alongside Ollama `/api/generate`.
- Wrapped untrusted headlines in `<headlines>...</headlines>` prompt delimiters, stripped `<`/`>`/newlines before interpolation, validated LLM indices strictly (rejecting booleans/out-of-range values), and tagged partial LLM runs as `llm:<MODEL_ID>+heuristic`.
- Hardened `_is_allowed_aux_url()` with exact path matching, literal `..` segment rejection, URL userinfo rejection, and `%2e`/`%2f`/`%5c` encoded traversal checks; disabled redirects (`allow_redirects=False`) on local LLM POST calls.
- Expanded `_redact_secrets()` to mask `crumb`, `token`, `api_key`, and `key` query params and applied it across all warning paths (including `yfinance.news`).
- Fixed `inferred_prev_close` market-day fallback and documented process-local pacing on `--delay`.
- URL-encoded ticker symbols in `sec_edgar_filings_lookup`, recorded `atm_put_strike` alongside `atm_strike`, and added `.expanduser()` in `resolve_output_path()`.

### `yf_research_app.0.2.3.html` (from `yf_research_app.0.2.2.html`)
- Added strict `<meta http-equiv="Content-Security-Policy">` (`default-src 'none'`, `base-uri 'none'`, `form-action 'none'`).
- Removed hardcoded personal Cloudflare Worker default URL; added optional `X-Proxy-Key` header field in Settings with automatic failover to `AUTO_PROXIES` (never sending the key to public proxies).
- Synced `SCRIPT_VERSION` and header labels to `0.2.3`, CLI command builder to `yf_research.0.1.3.py` (including `--no-gdelt`, `--llm-model`, `--llm-url`), and preserved `atm_put_strike` in Live Fetch and `reportShape`.
- Fixed plural phrase-blanking length in `scoreHeadlineHeuristic()`, sanitized LLM prompt headlines with strict index/sentiment validation, and halted without public proxy failover when a custom proxy returns HTTP 401.

### `worker.js`
- Added single-flight `authInFlight` coalescing for concurrent cold-start Yahoo cookie/crumb handshakes.
- Added constant-time `PROXY_KEY` verification via SHA-256 digest XOR with `X-Proxy-Key` header support (`?key=` retained for compatibility).
- Added configurable `ALLOWED_ORIGINS` CORS env var (returning `null` instead of disclosing an allowed origin to unauthorized callers), exact-vs-prefix path allow-listing and userinfo/traversal rejection in `isAllowed()`, `Cache-Control: no-store`, `redirect: "manual"` on crumb fetch, hop-0-only auth refresh, simplified `getSetCookie()` parsing, a 5 MiB streaming response body cap, and forced non-HTML `Content-Type` with `Content-Security-Policy: default-src 'none'; sandbox`.

### Docs
- Split cross-platform setup guide into `SETUP.md` and replaced `requirements.txt` with a valid PEP 508 dependency list for `pip install -r requirements.txt`.
- Fixed Markdown formatting in `README.md`.

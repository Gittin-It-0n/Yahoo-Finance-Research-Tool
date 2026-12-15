================================================================================
YAHOO FINANCE RESEARCH TOOL — SYSTEM, INPUT & WORKFLOW REQUIREMENTS
================================================================================
Repository: https://github.com/Gittin-It-0n/Yahoo-Finance-Research-Tool

Standalone Viewer : yf_research_app.0.2.3.html
Python CLI Engine : yf_research.0.1.3.py
Optional Proxy    : worker.js (Cloudflare Worker, paste-in deploy)

--------------------------------------------------------------------------------
1. OVERVIEW & STAGE ARCHITECTURE
--------------------------------------------------------------------------------

  This repository is a standalone data-collection and inspection stage:
  - yf_research.0.1.3.py produces deterministic, strict RFC 8259 JSON files
    designed to feed downstream analysis, database ingestion, or multi-stage
    research pipelines.
  - yf_research_app.0.2.3.html is a self-contained single-file HTML viewer
    that inspects any JSON output from disk (drag-and-drop or paste) or runs
    on-the-spot browser fetches with zero build step and zero CDN assets.
  - worker.js is an optional single-file Cloudflare Worker proxy for browser
    fetches when Yahoo Finance blocks cross-origin crumb requests.

--------------------------------------------------------------------------------
2. STANDALONE BROWSER VIEWER REQUIREMENTS (yf_research_app.0.2.3.html)
--------------------------------------------------------------------------------

  - Runtime: Any modern browser (Firefox, Chrome/Chromium, Edge, Safari) with
    JavaScript enabled.
  - Build / External Assets: None. Zero CDN scripts, zero Node/npm required.
  - Offline JSON Inspection: Works 100% locally via file drop or paste.
  - Live Fetch (Optional):
      * Default: Public CORS proxy cascade (allorigins, codetabs, corsproxy.io).
      * Self-hosted (recommended): Paste worker.js into the Cloudflare Workers
        dashboard and enter its URL (and optional PROXY_KEY) in Settings.
      * Finnhub (optional): Free API key stored only in browser localStorage.
      * Local LLM (optional): See Section 3.4 below.

--------------------------------------------------------------------------------
3. LOCAL PYTHON CLI REQUIREMENTS (yf_research.0.1.3.py)
--------------------------------------------------------------------------------

3.1 System Prerequisites
  - Python 3.10 or newer (Python 3.10 - 3.12 recommended).
  - Internet access to Yahoo Finance and (unless --no-gdelt) GDELT 2.0 Doc API.

3.2 Python Package Dependencies
  - yfinance>=0.2.50   : Yahoo Finance fundamentals, 1y OHLCV history, options
                         chains, institutional holders, and news feed (pulls
                         pandas and numpy automatically).
  - requests>=2.31.0   : Standard HTTP fallback for GDELT 2.0 and local LLMs.
  - curl-cffi>=0.7.0   : Preferred TLS-impersonating HTTP client for auxiliary
                         requests. Optional—if a prebuilt wheel is unavailable
                         on your OS/arch (e.g. Alpine/musl or older ARM), omit
                         it and yf_research.0.1.3.py falls back to requests.

3.3 Cross-Platform Environment Setup (venv or pipx)

  Option A — Standard Python venv (Linux / macOS / Windows)

    Linux / macOS (bash/zsh):
      git clone https://github.com/Gittin-It-0n/Yahoo-Finance-Research-Tool
      cd Yahoo-Finance-Research-Tool
      python3 -m venv .venv
      source .venv/bin/activate
      python -m pip install --upgrade pip
      pip install -r requirements.txt

    Windows (PowerShell):
      git clone https://github.com/Gittin-It-0n/Yahoo-Finance-Research-Tool
      cd Yahoo-Finance-Research-Tool
      py -3 -m venv .venv
      .\.venv\Scripts\Activate.ps1
      python -m pip install --upgrade pip
      pip install -r requirements.txt

    Windows (cmd.exe):
      git clone https://github.com/Gittin-It-0n/Yahoo-Finance-Research-Tool
      cd Yahoo-Finance-Research-Tool
      py -3 -m venv .venv
      .venv\Scripts\activate.bat
      python -m pip install --upgrade pip
      pip install -r requirements.txt

  Option B — Isolated pipx environment (useful on PEP 668 distros like
             Debian 12+ / Ubuntu 24.04+ / Arch where global pip is blocked)

    Linux / macOS (ephemeral):
      pipx run --spec yfinance --spec requests --spec curl-cffi \
        python yf_research.0.1.3.py <SYMBOL> ./reports/

    Linux / macOS (persistent pipx venv):
      pipx install yfinance
      pipx inject yfinance requests curl-cffi
      ~/.local/share/pipx/venvs/yfinance/bin/python yf_research.0.1.3.py <SYMBOL> ./reports/

    Windows (PowerShell, persistent pipx venv):
      pipx install yfinance
      pipx inject yfinance requests curl-cffi
      & "$env:USERPROFILE\pipx\venvs\yfinance\Scripts\python.exe" yf_research.0.1.3.py <SYMBOL> .\reports\

3.4 Local LLM Substitution (Optional Headline Classification)
  By default, headlines are scored by the built-in negation-aware heuristic
  with zero LLM dependency. To substitute any local LLM server:

  - Ollama (default endpoint: http://localhost:11434 -> /api/generate):
      python yf_research.0.1.3.py <SYMBOL> ./reports/ --llm-model <MODEL_ID>
      (Browser calls from yf_research_app.0.2.3.html require OLLAMA_ORIGINS set.)

  - OpenAI-compatible local servers (llama.cpp llama-server, LM Studio, vLLM,
    Jan, LocalAI) — pass a --llm-url ending in /v1 (routes to /v1/chat/completions):
      python yf_research.0.1.3.py <SYMBOL> ./reports/ \
        --llm-model <MODEL_ID> --llm-url http://localhost:8080/v1

  - If the local LLM is unreachable, returns non-200, or omits headline indices,
    the engine falls back to the heuristic automatically (and records
    "llm:<MODEL_ID>+heuristic" when both classifiers contributed).

3.5 CLI Usage, Arguments & Exit Codes

  Usage:
    python yf_research.0.1.3.py <SYMBOL> [OUTPUT_PATH]
    python yf_research.0.1.3.py <SYMBOL> ./reports/ --delay 2.0 --no-gdelt
    python yf_research.0.1.3.py <SYMBOL> ./reports/ --llm-model <MODEL_ID>

  CLI Arguments:
    <SYMBOL>            Ticker symbol matching ^[A-Z0-9^][A-Z0-9.\-^=]{0,14}$
    output              Optional output directory or explicit .json file path
                        (default: ./<SYMBOL>_research_<YYYYMMDD>.json)
    --delay             Minimum pacing delay in seconds for Yahoo (default: 2.0;
                        GDELT enforced >= 5.5s whenever delay > 0)
    --no-gdelt          Skip GDELT 2.0 Doc API queries (Yahoo news only)
    --llm-model         Optional local LLM model ID (<MODEL_ID>)
    --llm-url           Local LLM base URL (default: http://localhost:11434;
                        append /v1 for OpenAI-compatible servers)

  Exit Codes:
    0 - Success (valid JSON written atomically and echoed to stdout)
    1 - Transient network / rate-limit failure after bounded retries
    2 - Parsing, ticker validation, missing dependency, or file I/O failure

--------------------------------------------------------------------------------
4. OUTPUT DATA CONTRACT (FOR DOWNSTREAM TASKS)
--------------------------------------------------------------------------------

  Each CLI run writes strict RFC 8259 JSON (NaN/Inf sanitized to null, written
  atomically via mkstemp + fsync + os.replace) with top-level keys:
    - ticker                                : Normalized uppercase ticker
    - script_version                        : Engine version string ("0.1.3")
    - generated_at_utc                      : ISO-8601 UTC timestamp
    - data_architecture                     : Backends, sources, pacing delays
    - company_profile                       : Price, currency, market cap, beta
    - holdings_and_ownership                : Insider/inst %, short %, holders
    - liquidity_metrics                     : Cash, ratios, OCF, FCF, FCF/Debt
    - solvency_and_debt_metrics             : Debt, net debt, Debt/EBITDA, flags
    - valuation_and_profitability           : P/E, PEG, margins, ROE, growth
    - technical_and_volatility_context      : SMAs, 52W range, RV20/60, options
    - geopolitical_and_catalyst_intelligence: Sentiment, themes, deduped news
    - horizon_and_options_breakdown         : Short/mid/long scores & notes

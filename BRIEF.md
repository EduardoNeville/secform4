# secform4 — hosted server brief

Brief v1, 2026-12-15. Hosted service `secform4` on phalanx, registered at `https://gateway.openoid.eduardoneville.com` as provider `secform4`. Keyless.

## Identity
- provider id: `secform4`
- directory: `~/projects/openoid-servers/secform4`
- display name: SECForm4
- replaces: the paid `secform4` catalog listing (11 endpoints, $0.01/call, x402)
- category: `finance`

## Agent metadata
- keywords: insider trading, insider buys, insider sales, form 4, sec filings, institutional holders, 13f, 13d, 13g, hedge fund portfolio, insider stock options, sec cik, insider transactions, activist investor, ownership
- aliases: secform4, sec, edgar, form4, insider trades, institutional ownership
- not_for: no full SEC EDGAR filing search or financial statements; recent-flow lists are one page (~21–100 rows), not paginated or complete; 13F is the current quarter only; no Form 3/5 filings; not for VIN or market prices

## Endpoints
11 endpoints, canonical ids `secform4--<operation>` (for example `secform4--get_insider_buys`). The raw repo ids (`secform4--~<operation>`) are aliases accepted by the gateway; this server's own `/v1/run` takes the repo id. Table generated from `handler.mjs` (descriptions truncated to one line):

| canonical id | name | one-line |
|---|---|---|
| `secform4--get_13d_filings` | Get 13D filings | Returns recent Schedule 13D filings showing significant ownership positions (>5%) in public companies. 13D filers are activist investors… |
| `secform4--get_13g_filings` | Get 13G filings | Returns recent Schedule 13G filings showing passive ownership positions (>5%) in public companies. 13G filers are passive investors who do… |
| `secform4--get_company_insider_trading` | Get company insider trading | Insider purchases and sales from Form 4 filings for a company by SEC CIK: trade date with a Sale or Purchase label, reported time, insider… |
| `secform4--get_hedge_fund_portfolio` | Get hedge fund portfolio | Returns portfolio holdings for a specific institutional investor or hedge fund by CIK. Includes quarterly money flow, value history, S&P… |
| `secform4--get_insider_buy_sell_ratios` | Get insider buy/sell ratios | Returns aggregate insider buy/sell ratio data with daily data points going back to 2003 |
| `secform4--get_insider_buys` | Get insider buys | Returns recent insider purchase transactions from SEC Form 4 filings |
| `secform4--get_insider_sales` | Get insider sales | Returns recent insider sale transactions from SEC Form 4 filings |
| `secform4--get_institution_holders` | Get institutional holders | Institutional (13F) holders of a company by CIK: a holder table (tableData) for the quarter in currentQuarter, plus per-quarter history… |
| `secform4--get_significant_insider_buys` | Get significant insider buys | Returns insider purchase transactions filtered to significant buys only (larger dollar amounts) |
| `secform4--get_stock_options` | Get insider stock options | Returns recent stock option transactions including exercises, awards, grants, conversions, and tax withholdings from SEC Form 4 filings |
| `secform4--search` | Search filings | Insider purchases and sales from Form 4 filings for a company by ticker, CIK or company name: trade date with a Sale or Purchase label… |

## Runtime contract
- `PORT` env (server defaults to 8080; the container sets it explicitly), `HOST` env (defaults to `0.0.0.0`)
- `GET /health` → `{"ok":true,"provider":"secform4","endpoints":11}`
- `GET /openapi.json` → OpenAPI 3.1 with `POST /v1/run`, the endpoint id enum and an `x-endpoints` block carrying each row's input schema
- `POST /v1/run` `{"endpoint":"<id>","input":{…}}` → `{"ok":true,"endpoint","data"}` or `{"ok":false,"error":{"code","message"}}`; body limit 1 MB
- no server-side schema pass: each handler validates its own input and throws `ToolError`; status map: 400 `invalid_input` (bad JSON, missing endpoint, input not an object), 404 `unknown_endpoint`/`not_found`, 405 `method_not_allowed`, 422 handler `ToolError` (`invalid_input`, `not_found`, `rate_limited`, `upstream_error`, `upstream_invalid`, `upstream_changed`, `upstream_unavailable`, `fetch_failure`, `dns_failure`, `blocked_target`), 500 `internal`
- upstream fetch budget 8 s per `fetchDoc` call, absolute across DNS resolution, the pacing wait, redirect hops (max 5) and the full response body read; two-fetch `search` plus its two 1 s pacing waits stays around 18 s, safely below the gateway's 25 s per-backend ceiling; response cap 4 MB; 1 s pacing between live origin requests; identical in-flight fetches are coalesced
- 10-minute TTL in-process cache, LRU-bounded to 100 entries

## Upstream
- origin hosts: `https://www.secform4.com` (public HTML pages and the site's own `/jml_secform4/` JSON), plus `https://www.sec.gov/files/company_tickers.json` for ticker/name resolution in `search`
- User-Agent: `OpenoidBot/0.1 (+https://openoid.eduardoneville.com)`
- robots.txt: never requests disallowed paths (`/administrator/`, `/api/`, `/insider-trading-search`, `/insider-trading/*-*.htm`, `/13d-13g-filings`, `/filings/`, `/13dg/`, `/holding-history/`); no CAPTCHA, stealth browser, proxy rotation or forged sessions
- quirks: 13F feeds always serve the current quarter (`quarter` is echoed as `requested_quarter`); buy/sell ratios come from an undocumented anonymous `getRatios.php` feed; `reported_at` is US Eastern wall-clock time with no offset; filing links pointing at `/13dg/...` are passed through but never fetched
- SEC's data should be attributed to the SEC; no resale/redistribution promise

## Secrets
None. Keyless.

## Hosting
- compose service `secform4` in `~/projects/openoid-gateway/deploy/docker-compose.yml`, internal port 8080, healthcheck `/health`
- image `ghcr.io/eduardoneville/openoid-servers:${OPENOID_GW_TAG:-latest}` (one image for all 14 servers, `deploy/Dockerfile.servers`); limits 192 MB / 0.5 CPU; `restart: unless-stopped`
- gateway route `https://gateway.openoid.eduardoneville.com` provider `secform4`; registry entry generated from `handler.mjs` by `node scripts/build-registry.mjs` in `~/projects/openoid-gateway`
- deploy: push `openoid-gateway` `main` (CI rebuilds both images and runs `docker compose up -d --wait`); recreate the backend after a submodule bump

## Verification
- `node test/smoke.mjs` → live origin, prints `13 ok` (~12 s); `node test/unit.mjs` → offline, prints `unit ok`; `node test/contract.mjs` → offline HTTP surface check on `PORT=0`, prints `contract ok`
- manual contract check (after `PORT=8080 node server.mjs`; also covered by `node test/contract.mjs`):
  - `curl -s localhost:8080/health` → `{"ok":true,"provider":"secform4","endpoints":11}`
  - `curl -s localhost:8080/openapi.json` → OpenAPI document naming all 11 ids
  - `curl -s -X POST localhost:8080/v1/run -H 'content-type: application/json' -d '{"endpoint":"secform4--~get_insider_buys","input":{}}'` → `{"ok":true,...}`
- all pass before the gateway registers it

## Pointers
`UPSTREAM.md` (reverse-engineering brief, input specs), `README.md` (run it, measured gaps vs paid), `AGENTS.md` (rules for editing this repo).

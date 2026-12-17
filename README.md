# secform4 — free stand-in

Replaces the paid **SECForm4** catalog listing (11 endpoints, $0.01 per call, x402)
with native Openoid handlers that read the same public origin and return typed JSON.
No key, no account, no payment. Endpoint list, runtime contract and hosting facts
live in [`BRIEF.md`](BRIEF.md); the paid-listing spec is in [`UPSTREAM.md`](UPSTREAM.md).

## Run it

Node 22+, zero dependencies.

```sh
node server.mjs        # listens on 0.0.0.0:8080 (PORT and HOST override; PORT=0 picks a free port)
node test/contract.mjs # offline HTTP surface checks -> "contract ok"
node test/smoke.mjs    # live shape test -> "13 ok" (~12 s)
node test/unit.mjs     # offline checks -> "unit ok"
```

```sh
curl -s -X POST localhost:8080/v1/run \
  -H 'content-type: application/json' \
  -d '{"endpoint":"secform4--~search","input":{"query":"AAPL"}}'
```

One request per call (`search` makes two: the EDGAR ticker map, then the company
page), 1 s paced, each fetch (DNS, pacing, redirects, body) bounded by an 8 s
absolute budget so the two-fetch `search` stays around 18 s, under the gateway's
25 s ceiling; 10-minute TTL cache
bounded to 100 entries, descriptive
`OpenoidBot/0.1 (+https://openoid.eduardoneville.com)` User-Agent. Paths that
`robots.txt` disallows are never fetched; no CAPTCHA, stealth browser, proxy
rotation or session forging.

## Measured gaps vs the paid listing

- **Latest quarter only.** Both 13F feeds ignore the `quarter` argument — the site
  serves `currentQuarter` for every request. `get_hedge_fund_portfolio` accepts
  `quarter`, echoes it as `requested_quarter`, and always returns the current
  quarter; per-quarter *history* (54 quarters of counts, share counts, money flow,
  value and index level) is included.
- **No HTML in fields.** The paid `tableData` carries HTML with links; here every
  cell is plain text and the link is a separate `*_url` field.
- **One page of data, no pagination.** Recent-flow lists carry ~100 rows (buys
  ~70, significant ~30), the 13D/13G pages ~21 rows, a company's insider page ~40
  rows, institutional holders 200 rows, a fund portfolio 30 rows.
- **`search` is not the site's search.** That path (`/insider-trading-search`) is
  disallowed by `robots.txt`, so a ticker or name is resolved against SEC EDGAR's
  `company_tickers.json` and then read off the company page; it returns one
  `matched` company, not a list of candidates.
- **Buy/sell ratios come from an undocumented feed.** The JSON feed its own charts
  call (`/jml_secform4/ratios/getRatios.php`) is public and anonymous; if it is
  gated the endpoint fails with `upstream_invalid`.
- **Fields dropped rather than guessed:** per-row money flow and P&L (0 in every row
  read), `sharesChanged` (identical to `shares`), the per-row history link, and the
  site's `#`/`al` bookkeeping columns.
- **`reported_at` has no timezone offset.** US Eastern wall-clock time as printed,
  never shifted.
- **Not covered at all:** Form 3/5 filings, per-option grant detail beyond the
  printed exercisable and expiration dates, insider ownership history, and any
  date-range or issuer filter on the recent-flow lists.

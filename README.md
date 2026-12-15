# secform4 — free stand-in

Replaces the paid **SECForm4** catalog rows (11 endpoints, $0.01 per call, x402) with
native Openoid handlers that read the same public origin and return typed JSON. No key,
no account, no payment.

```
node server.mjs        # HTTP surface on :8080 (PORT overrides)
node test/smoke.mjs    # live shape test → "12 ok"
```

Node 22+, zero dependencies.

## Endpoints

Ids are the catalog's own, so loading this module retires the paid rows rather than
adding a second provider. Every handler is one upstream request (`search` makes two: the
EDGAR ticker map, then the company page), cached for 10 minutes.

| id | returns | input |
| --- | --- | --- |
| `secform4--~get_company_insider_trading` | Form 4 purchases/sales for one issuer: trade date + label, reported time, insider, role, shares, average price, total, shares owned, filing URL | `cik` |
| `secform4--~search` | the same, resolved from a ticker, CIK or company name | `query` |
| `secform4--~get_insider_buys` | recent open-market purchases across all issuers | — |
| `secform4--~get_insider_sales` | recent open-market sales across all issuers | — |
| `secform4--~get_significant_insider_buys` | recent purchases, the site's "significant" slice | — |
| `secform4--~get_stock_options` | option awards, exercises, conversions, gifts, tax withholding | — |
| `secform4--~get_insider_buy_sell_ratios` | daily buy/sell counts and dollar volume since 2003-07-01, plus S&P 500 / DOW / NASDAQ comparison | — |
| `secform4--~get_13d_filings` | recent Schedule 13D filings with shares, percent owned and the change since the last report | — |
| `secform4--~get_13g_filings` | the same for Schedule 13G | — |
| `secform4--~get_institution_holders` | 13F holders of one issuer for the latest quarter, plus 54 quarters of holder count, share count and money flow | `cik`, optional `symbol`, `name`, `shares_outstanding` |
| `secform4--~get_hedge_fund_portfolio` | a fund's 13F portfolio: holdings table, value history, quarterly money flow, S&P 500 comparison, manager/address summary | `cik`, optional `name`, `quarter` |

Parameter names and schemas are the catalog's, unchanged.

## Differences from the paid version

Read this before swapping it in.

- **Latest quarter only.** Both 13F feeds ignore the `quarter` argument — the site serves
  `currentQuarter` for every request. `get_hedge_fund_portfolio` accepts `quarter`, echoes it
  back as `requested_quarter`, and always returns the current quarter; there is no historical
  backfill. Per-quarter *history* (54 quarters of counts, share counts, money flow, value and
  index level) is included, which is what the paid endpoint advertises.
- **No HTML in fields.** The paid `tableData` carries HTML with links; here every cell is plain
  text and the link is a separate `*_url` field.
- **One page of data, no pagination.** Recent-flow lists carry ~100 rows (buys ~70, significant
  ~30), the 13D/13G pages ~21 rows, a company's insider page ~40 rows, institutional holders 200
  rows, a fund portfolio 30 rows. The paid endpoints paginate or slice upstream; this does not.
- **`search` is not the site's search.** That path (`/insider-trading-search`) is disallowed by
  `robots.txt`, so a ticker or name is resolved against SEC EDGAR's official `company_tickers.json`
  and then read off the company page. Names match ticker-exact → title-exact → title-prefix →
  title-substring; it returns one `matched` company, not a list of candidates.
- **Buy/sell ratios come from an undocumented feed.** The visible page is Pro-gated and has no
  table; the JSON feed its own charts call (`/jml_secform4/ratios/getRatios.php`) is public and
  anonymous. If that feed is ever gated the endpoint fails with `upstream_invalid`, it does not
  quietly return empty data.
- **Fields dropped rather than guessed:** per-row money flow and P&L (0 in all 230 rows read),
  `sharesChanged` (identical to `shares` in every row, so not a delta), the per-row history link,
  and the site's `#`/`al` bookkeeping columns.
- **`reported_at` has no timezone offset.** The site prints US Eastern wall-clock time without
  saying so; values are `YYYY-MM-DDTHH:MM:SS` exactly as printed, never shifted.
- **No delay, but no guarantee.** The paid listing says insider buys are delayed six months for
  public users. The pages read here were current (2026-12-14) — the delay applies to the paid
  site's own free accounts, not to these public tables — but nothing stops the site changing that.
- **Not covered at all:** Form 3/5 filings, per-option grant detail beyond the printed exercisable
  and expiration dates, insider ownership history, and any date-range or issuer filter on the
  recent-flow lists.

## How it plugs into Openoid

`handler.mjs` exports `{ PROVIDER, ENDPOINTS, HANDLERS }` in the shape of
`~/projects/openoid/src/free-data.mjs`, so it registers with the other free clusters:

```js
import { PROVIDER as SECFORM4, ENDPOINTS as SECFORM4_EPS, HANDLERS as SECFORM4_H } from './path/to/secform4/handler.mjs';
```

`input` is imported from each endpoint module, so the published schema and the parser cannot drift.

## Sources, robots.txt and rate limits

One request per call, 1 s between live origin requests (concurrent fetches queue behind the
gap and identical in-flight fetches are coalesced), a 10-minute TTL cache bounded to 100
entries (LRU), and a descriptive `OpenoidBot/0.1 (+https://openoid.eduardoneville.com)`
User-Agent.

Paths read: `/insider-trading/<cik>.htm`, `/all-buys`, `/insider-sales`, `/significant-buys`,
`/stock-options`, `/13d-filings`, `/13g-filings`, `/jml_secform4/ratios/getRatios.php`,
`/jml_secform4/modules/ajax/getInstitutionHolders.php`, `/jml_secform4/modules/ajax/getPortfolioHoldings.php`,
plus `https://www.sec.gov/files/company_tickers.json` for ticker resolution.

Paths `robots.txt` disallows for `*` and this code never requests: `/insider-trading-search`,
`/insider-trading/*-*.htm`, `/13d-13g-filings`, `/filings/`, `/13dg/`, `/13dg-holding-history/`,
`/holding-history/`, `/api/`, `/administrator/` and the other Joomla internals. Some filing and
filer links returned in the data point at `/13dg/...`; those are passed through as the page
publishes them and are never fetched by this code.

No CAPTCHA solving, no stealth browser, no proxy rotation, no session forging: only public HTML
and the site's own anonymous JSON endpoints.

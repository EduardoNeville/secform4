# UPSTREAM — reverse-engineering brief (historical): SECForm4 (`secform4`)

Generated 2026-12-14 from `~/projects/openoid/data/catalog.json` and
`data/harvest/details.jsonl`. Everything below was measured from this host; re-verify before trusting it.

## What the paid listing sells

Insider buys and sales, 13D/13G filings, institutional holders and hedge-fund portfolios parsed from SEC filings.

- catalog: **11 endpoints**, `access: x402`, billed x402 on eip155:8453, eip155:143
- price range: 0.01 – 0.01 USD per call
- the marketplace documents it at `https://parse.bot/marketplace/secform4-com-api` — a generated scraper page, not an API

## The origin

- base URLs: `https://www.secform4.com`
- wall: none — public HTML, and SEC EDGAR is the real source

| url | measured 2026-12-14 | note |
|---|---|---|
| `https://www.secform4.com/insider-trading/320193.htm` | 200 text/html 76222B | insider trade table for a CIK |
| `https://www.secform4.com/robots.txt` | 200 text/plain | disallows /administrator/ and /api/ |
| `https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json` | 200 application/json 3859564B | official alternative, needs a descriptive UA |

## What the workspace already verified

- verdict: **keyless** — Insider buys/sales, 13D/13G filings, institutional holders, hedge fund portfolios

- `keyless` SEC EDGAR Company Facts — https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json (200, 3859564B) Comprehensive XBRL financial facts; requires descriptive User-Agent (e.g., 'OpenoidBot/0.1 (+https://openoid.eduardoneville.com)')
- `keyless` SEC EDGAR Submissions (Form 4, 13D, 13G) — https://data.sec.gov/submissions/CIK0000320193.json (200, 163883B) Includes insiderTransactionForIssuerExists flag and filing history; same UA requirement
- `keyless` SEC EDGAR Full-Text Search — https://efts.sec.gov/LATEST/search-index?q=form+4+apple (200, 62640B) Search across all EDGAR filings including Form 4

## The specification you must reproduce

### `secform4--~get_13d_filings`
- **Get 13D filings** — `GET /get_13d_filings`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns recent Schedule 13D filings showing significant ownership positions (>5%) in public companies. 13D filers are activist investors who intend to influence the company.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `secform4--~get_13g_filings`
- **Get 13G filings** — `GET /get_13g_filings`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns recent Schedule 13G filings showing passive ownership positions (>5%) in public companies. 13G filers are passive investors who do not intend to influence the company.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `secform4--~get_company_insider_trading`
- **Get company insider trading** — `GET /get_company_insider_trading`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Insider purchases and sales from Form 4 filings for a company by SEC CIK: trade date with a Sale or Purchase label, reported time, insider and role, shares, average price, total, shares owned and a filing_url. Purchases and sales only, not a complete Form 4 feed.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "cik": {
    "description": "SEC CIK number of the company (e.g. '320193' for Apple Inc, '789019' for Microsoft)",
    "type": "string"
   }
  },
  "required": [
   "cik"
  ]
 }
}
```
### `secform4--~get_hedge_fund_portfolio`
- **Get hedge fund portfolio** — `GET /get_hedge_fund_portfolio`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns portfolio holdings for a specific institutional investor or hedge fund by CIK. Includes quarterly money flow, value history, S&P 500 comparison, summary info, and a detailed holdings table. The tableData holding field contains HTML with links to company pages.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "cik": {
    "description": "SEC CIK number of the institution (e.g. '1067983' for Berkshire Hathaway)",
    "type": "string"
   },
   "name": {
    "description": "Institution name for display context",
    "type": "string"
   },
   "quarter": {
    "description": "Specific quarter to query in format YYYYQn (e.g. '2025Q4'). Omitting returns the latest available quarter.",
    "type": "string"
   }
  },
  "required": [
   "cik"
  ]
 }
}
```
### `secform4--~get_insider_buy_sell_ratios`
- **Get insider buy/sell ratios** — `GET /get_insider_buy_sell_ratios`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns aggregate insider buy/sell ratio data with daily data points going back to 2003. Includes buy count, sell count, buy dollar volume, sell dollar volume per day, plus market index comparison data for S&P 500, DOW, and NASDAQ.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `secform4--~get_insider_buys`
- **Get insider buys** — `GET /get_insider_buys`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns recent insider purchase transactions from SEC Form 4 filings. Data is delayed by 6 months for public users. Each transaction includes company info, insider relationship, share count, price, and filing link.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `secform4--~get_insider_sales`
- **Get insider sales** — `GET /get_insider_sales`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns recent insider sale transactions from SEC Form 4 filings. Each transaction includes company info, insider relationship, share count, price, and filing link.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `secform4--~get_institution_holders`
- **Get institutional holders** — `GET /get_institution_holders`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Institutional (13F) holders of a company by CIK: a holder table (tableData) for the quarter in currentQuarter, plus per-quarter history (quarterList, holderCntList, stockShareCntList, moneyflow). Each holder row carries its quarter and report_date_time (the filing time, not the quarter the position is for).
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "symbol": {
    "description": "Stock ticker symbol for display context",
    "type": "string"
   },
   "cik": {
    "description": "SEC CIK number of the company (e.g. '320193' for Apple Inc)",
    "type": "string"
   },
   "name": {
    "description": "Company name for display context",
    "type": "string"
   },
   "shares_outstanding": {
    "description": "Number of shares outstanding for ownership percentage calculation",
    "type": "integer"
   }
  },
  "required": [
   "cik"
  ]
 }
}
```
### `secform4--~get_significant_insider_buys`
- **Get significant insider buys** — `GET /get_significant_insider_buys`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns insider purchase transactions filtered to significant buys only (larger dollar amounts). Same fields as get_insider_buys but limited to higher-value transactions.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `secform4--~get_stock_options`
- **Get insider stock options** — `GET /get_stock_options`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Returns recent stock option transactions including exercises, awards, grants, conversions, and tax withholdings from SEC Form 4 filings.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `secform4--~search`
- **Search filings** — `GET /search`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Insider purchases and sales from Form 4 filings for a company by ticker, CIK or company name: trade date with a Sale or Purchase label, reported time, insider and role, shares, average price, total, shares owned and a filing_url. Purchases and sales only, not a complete Form 4 feed.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "query": {
    "description": "Search query - company ticker symbol (e.g. 'AAPL'), CIK number (e.g. '320193'), or company name (e.g. 'Apple')",
    "type": "string"
   }
  },
  "required": [
   "query"
  ]
 }
}
```

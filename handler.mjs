// Free stand-in for the paid `secform4` catalog rows, in the shape Openoid's
// free-data loader expects: each row runs a native handler over the public site
// instead of calling a paid upstream. Names, descriptions and input schemas are
// the catalog's own, in BRIEF order; `input` is taken from the endpoint module so
// the published schema and the handler can never drift apart.
import * as get13dFilings from './endpoints/secform4--get_13d_filings.mjs';
import * as get13gFilings from './endpoints/secform4--get_13g_filings.mjs';
import * as getCompanyInsiderTrading from './endpoints/secform4--get_company_insider_trading.mjs';
import * as getHedgeFundPortfolio from './endpoints/secform4--get_hedge_fund_portfolio.mjs';
import * as getInsiderBuySellRatios from './endpoints/secform4--get_insider_buy_sell_ratios.mjs';
import * as getInsiderBuys from './endpoints/secform4--get_insider_buys.mjs';
import * as getInsiderSales from './endpoints/secform4--get_insider_sales.mjs';
import * as getInstitutionHolders from './endpoints/secform4--get_institution_holders.mjs';
import * as getSignificantInsiderBuys from './endpoints/secform4--get_significant_insider_buys.mjs';
import * as getStockOptions from './endpoints/secform4--get_stock_options.mjs';
import * as search from './endpoints/secform4--search.mjs';

export { ToolError } from './lib.mjs';

export const PROVIDER = {
  id: 'secform4',
  name: 'SECForm4',
  description:
    'Insider buys and sales, 13D/13G filings, institutional holders and hedge-fund portfolios parsed from SEC filings.',
  url: 'https://www.secform4.com',
  docs_url: 'https://www.secform4.com/',
};

const TAGS = ['free', 'no-markup', 'insider-trading'];

// The catalog ids are `secform4--~<handler>`; the files on disk drop the `~`.
const idOf = (key) => `secform4--~${key}`;

const sources = [
  {
    key: 'get_13d_filings',
    mod: get13dFilings,
    name: 'Get 13D filings',
    description:
      'Returns recent Schedule 13D filings showing significant ownership positions (>5%) in public companies. 13D filers are activist investors who intend to influence the company.',
  },
  {
    key: 'get_13g_filings',
    mod: get13gFilings,
    name: 'Get 13G filings',
    description:
      'Returns recent Schedule 13G filings showing passive ownership positions (>5%) in public companies. 13G filers are passive investors who do not intend to influence the company.',
  },
  {
    key: 'get_company_insider_trading',
    mod: getCompanyInsiderTrading,
    name: 'Get company insider trading',
    description:
      'Insider purchases and sales from Form 4 filings for a company by SEC CIK: trade date with a Sale or Purchase label, reported time, insider and role, shares, average price, total, shares owned and a filing_url. Purchases and sales only, not a complete Form 4 feed.',
  },
  {
    key: 'get_hedge_fund_portfolio',
    mod: getHedgeFundPortfolio,
    name: 'Get hedge fund portfolio',
    description:
      'Returns portfolio holdings for a specific institutional investor or hedge fund by CIK. Includes quarterly money flow, value history, S&P 500 comparison, summary info, and a detailed holdings table. The tableData holding field contains HTML with links to company pages.',
  },
  {
    key: 'get_insider_buy_sell_ratios',
    mod: getInsiderBuySellRatios,
    name: 'Get insider buy/sell ratios',
    description:
      'Returns aggregate insider buy/sell ratio data with daily data points going back to 2003. Includes buy count, sell count, buy dollar volume, sell dollar volume per day, plus market index comparison data for S&P 500, DOW, and NASDAQ.',
  },
  {
    key: 'get_insider_buys',
    mod: getInsiderBuys,
    name: 'Get insider buys',
    description:
      'Returns recent insider purchase transactions from SEC Form 4 filings. Data is delayed by 6 months for public users. Each transaction includes company info, insider relationship, share count, price, and filing link.',
  },
  {
    key: 'get_insider_sales',
    mod: getInsiderSales,
    name: 'Get insider sales',
    description:
      'Returns recent insider sale transactions from SEC Form 4 filings. Each transaction includes company info, insider relationship, share count, price, and filing link.',
  },
  {
    key: 'get_institution_holders',
    mod: getInstitutionHolders,
    name: 'Get institutional holders',
    description:
      'Institutional (13F) holders of a company by CIK: a holder table (tableData) for the quarter in currentQuarter, plus per-quarter history (quarterList, holderCntList, stockShareCntList, moneyflow). Each holder row carries its quarter and report_date_time (the filing time, not the quarter the position is for).',
  },
  {
    key: 'get_significant_insider_buys',
    mod: getSignificantInsiderBuys,
    name: 'Get significant insider buys',
    description:
      'Returns insider purchase transactions filtered to significant buys only (larger dollar amounts). Same fields as get_insider_buys but limited to higher-value transactions.',
  },
  {
    key: 'get_stock_options',
    mod: getStockOptions,
    name: 'Get insider stock options',
    description:
      'Returns recent stock option transactions including exercises, awards, grants, conversions, and tax withholdings from SEC Form 4 filings.',
  },
  {
    key: 'search',
    mod: search,
    name: 'Search filings',
    description:
      'Insider purchases and sales from Form 4 filings for a company by ticker, CIK or company name: trade date with a Sale or Purchase label, reported time, insider and role, shares, average price, total, shares owned and a filing_url. Purchases and sales only, not a complete Form 4 feed.',
  },
];

export const ENDPOINTS = sources.map(({ key, mod, name, description }) => ({
  id: idOf(key),
  provider: PROVIDER.id,
  name,
  description,
  price_micros: 0,
  category: 'finance',
  tags: TAGS,
  handler: idOf(key),
  input: mod.input,
}));

export const HANDLERS = Object.fromEntries(sources.map(({ key, mod }) => [idOf(key), mod.handler]));

// The site's own search pages are robots-disallowed, so a free-text query is
// resolved against SEC EDGAR's official ticker map and then read off the public
// company page. Two requests per call: EDGAR (any query that is not a bare CIK)
// and the company page.
import { fetchDoc, jsonDoc, firstTableWithHeader, squash, num, money, isoLocal, normaliseCik, abs, ToolError, bad } from '../lib.mjs';

export const input = {
  "type": "object",
  "additionalProperties": false,
  "required": ["query"],
  "properties": {
    "query": {
      "type": "string",
      "description": "Search query - company ticker symbol (e.g. 'AAPL'), CIK number (e.g. '320193'), or company name (e.g. 'Apple')"
    }
  }
};

const TICKER_MAP = 'https://www.sec.gov/files/company_tickers.json';
const pageUrl = (cik) => `https://www.secform4.com/insider-trading/${cik}.htm`;

// Same first table as get_company_insider_trading: purchases and sales only.
function readTransaction(cells) {
  if (cells.length < 10) return null;
  const [date, reported, , , insider, shares, price, amount, owned, filing] = cells;
  const trade_date = squash(date.text).match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  const label = squash(date.lines[1] ?? date.text);
  const type = /purchase/i.test(label) ? 'Purchase' : /sale/i.test(label) ? 'Sale' : null;
  if (!trade_date || !type) return null;
  return {
    trade_date,
    type,
    reported_at: isoLocal(reported.lines[0] ?? '', reported.lines[1] ?? ''),
    insider: squash(insider.lines[0] ?? '') || null,
    role: insider.lines.length > 1 ? squash(insider.lines.slice(1).join(' ')) : null,
    shares: num(shares.text),
    average_price: money(price.text),
    total_amount: money(amount.text),
    shares_owned: num(owned.lines[0] ?? owned.text),
    // "(Direct)" or the rarer "(Indirect<BR>Direct)" holding pair
    ownership: [...owned.text.matchAll(/\b(Indirect|Direct)\b/g)].map((m) => m[1]).join(', ') || null,
    insider_url: abs(insider.links[0]),
    filing_url: abs(filing.links[0]),
  };
}

function parseCompanyPage(html) {
  const title = squash(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  const head = title.match(/^(.*?)\s*\(([A-Z0-9.\-]+)\)\s*-\s*Insider Trading/i);
  const table = firstTableWithHeader(html, ['Transaction Date', 'Shares Traded', 'Filing']);
  return { company: head?.[1] ?? null, symbol: head?.[2] ?? null, transactions: (table?.rows ?? []).map(readTransaction).filter(Boolean) };
}

function matchRegistrant(entries, query) {
  const q = query.toLowerCase();
  return entries.find((e) => e.ticker.toLowerCase() === q)
    ?? entries.find((e) => e.title.toLowerCase() === q)
    ?? entries.find((e) => e.title.toLowerCase().startsWith(q))
    ?? entries.find((e) => e.title.toLowerCase().includes(q))
    ?? null;
}

export async function handler(input) {
  const query = squash(input?.query);
  if (!query) throw bad('query is required');

  let matched;
  if (/^\d+$/.test(query)) {
    matched = { cik: normaliseCik(query), ticker: null, title: null };
  } else {
    const map = await jsonDoc(TICKER_MAP);
    const entries = Object.values(map).map((e) => ({ cik: String(e.cik_str), ticker: String(e.ticker), title: String(e.title) }));
    matched = matchRegistrant(entries, query);
    if (!matched) throw new ToolError('not_found', `no SEC registrant matches "${query}"`);
  }

  const source_url = pageUrl(matched.cik);
  const doc = await fetchDoc(source_url);
  const page = parseCompanyPage(doc.text);
  return {
    query,
    cik: matched.cik,
    company: page.company,
    symbol: page.symbol,
    source_url,
    count: page.transactions.length,
    transactions: page.transactions,
    // A CIK query carries no name of its own, so the page title fills it in.
    matched: { cik: matched.cik, ticker: matched.ticker ?? page.symbol, title: matched.title ?? page.company },
  };
}

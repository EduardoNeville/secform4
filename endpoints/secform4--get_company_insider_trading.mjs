// Purchases and sales from the public secform4 company page. One request per call.
import { fetchDoc, firstTableWithHeader, squash, num, money, isoLocal, normaliseCik, abs } from '../lib.mjs';

export const input = {
  "type": "object",
  "additionalProperties": false,
  "required": ["cik"],
  "properties": {
    "cik": {
      "type": "string",
      "description": "SEC CIK number of the company (e.g. '320193' for Apple Inc, '789019' for Microsoft)"
    }
  }
};

// Header text is "Transaction Date | Reported DateTime | Company | Symbol | Insider
// Relationship | Shares Traded | Average Price | Total Amount | Shares Owned | Filing".
// Each cell packs several values behind <BR>, so lines are read positionally.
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

export async function handler(input) {
  const cik = normaliseCik(input?.cik);
  const source_url = `https://www.secform4.com/insider-trading/${cik}.htm`;
  const doc = await fetchDoc(source_url);
  const { company, symbol, transactions } = parseCompanyPage(doc.text);
  return { cik, company, symbol, source_url, count: transactions.length, transactions };
}

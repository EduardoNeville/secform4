// Recent option-related Form 4 rows (awards, exercises, conversions, tax
// withholdings, gifts, sales, purchases) from secform4.com's /stock-options table.
import { ToolError, abs, firstTableWithHeader, fetchDoc, isoLocal, money, num, squash } from '../lib.mjs';

const SOURCE_URL = 'https://www.secform4.com/stock-options';
const CIK_IN_FILING = /\/filings\/(\d+)\//i;
const CIK_IN_HREF = /\/insider-trading\/(\d+)\.htm/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const input = { type: 'object', additionalProperties: true, properties: {} };

const dateOf = (s) => (DATE.test(squash(s)) ? squash(s) : null);
const cikOf = (cell, re) => cell.links.map((h) => h.match(re)?.[1]).find(Boolean) ?? null;

// Header: Transaction Date | Reported DateTime | Exercisable Expiration | Company |
// Symnbol | Insider Relationship | Shares Traded | Conversion Price | Shares Owned | Filing.
// The type label ("Option Award", "Conversion (A)", ...) is the site's own, kept verbatim.
function toTransaction(cells) {
  const [traded, reported, expiry, company, symbol, insider, shares, price, owned, filing] = cells;
  if (!traded || !reported || !company || !insider) return null;
  const ownership = (owned.lines[1] ?? '').replace(/[()]/g, '').trim();
  return {
    trade_date: traded.lines.find((l) => DATE.test(l)) ?? null,
    type: traded.lines.filter((l) => !DATE.test(l)).join(' ') || null,
    reported_at: isoLocal(reported.lines[0], reported.lines[1]),
    exercisable_date: dateOf(expiry.lines[0]),
    expiration_date: dateOf(expiry.lines[1]),
    company: squash(company.lines[0]) || null,
    symbol: squash(symbol.text) || null,
    company_cik: cikOf(filing, CIK_IN_FILING) ?? cikOf(company, CIK_IN_HREF),
    insider: squash(insider.lines[0]) || null,
    role: squash(insider.lines.slice(1).join(' ')) || null,
    shares: num(shares.text),
    conversion_price: money(price.text),
    shares_owned: num(owned.lines[0] ?? owned.text),
    ownership: ownership ? ownership.toLowerCase() : null,
    insider_url: abs(insider.links[0]),
    filing_url: abs(filing.links[0]),
  };
}

export async function handler(input) {
  const doc = await fetchDoc(SOURCE_URL);
  // A few rows print an empty symbol cell as a bare `<td/>`; that self-closing
  // tag would swallow the next cell, so normalise it before reading the table.
  const html = doc.text.replace(/<td\s*\/>/gi, '<td></td>');
  const table = firstTableWithHeader(html, ['Transaction', 'Insider']);
  if (!table) throw new ToolError('upstream_changed', 'stock options table missing from the page');
  const transactions = table.rows.map(toTransaction).filter(Boolean);
  if (!transactions.length) throw new ToolError('upstream_changed', 'stock options table had no readable rows');
  return { source_url: SOURCE_URL, count: transactions.length, transactions };
}

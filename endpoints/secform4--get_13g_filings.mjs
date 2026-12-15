// Real-time 13G filings table from the free secform4 page (not the robots-disallowed
// /13d-13g-filings path). One upstream request per call.
import { fetchDoc, firstTableWithHeader, squash, num, pct, isoLocal, abs, ToolError } from '../lib.mjs';

export const input = { type: 'object', additionalProperties: true, properties: {} };

const SOURCE = 'https://www.secform4.com/13g-filings';
const TYPE = '13G';

export async function handler() {
  const doc = await fetchDoc(SOURCE);
  const table = firstTableWithHeader(doc.text, ['Reported DateTime', 'Type', 'Company Symbol']);
  if (!table) throw new ToolError('upstream_invalid', '13G filing table not found on page');

  const filings = [];
  for (const cells of table.rows) {
    if (cells.length < 7) continue;
    const reported = cells[0].lines;
    const type = squash(cells[2].text);
    if (type !== TYPE) continue; // the page carries both types at times; keep this endpoint's
    const reported_at = isoLocal(reported[0], reported[1]);
    if (!reported_at) continue;
    const company = cells[3].lines;
    const filedBy = cells[4].links[0] ?? null;
    const owned = cells[5].lines;
    const delta = cells[6].lines;
    filings.push({
      reported_at,
      trade_date: /^\d{4}-\d{2}-\d{2}$/.test(cells[1].lines[0] ?? '') ? cells[1].lines[0] : null,
      type,
      change_type: reported[2] ?? null,
      company: company[0] ?? null,
      symbol: company[1] ?? null,
      filed_by: cells[4].lines[0] ?? null,
      shares_owned: num(owned[0]),
      percent_owned: pct(owned[1]),
      shares_change: num(delta[0]),
      change_pct: pct(delta[1]),
      new_position: /new position/i.test(delta[1] ?? ''),
      filed_by_url: abs(filedBy),
      filing_url: abs(cells[7]?.links[0]),
    });
  }

  const as_of = filings.reduce((max, f) => (f.reported_at > max ? f.reported_at : max), '').slice(0, 10) || null;
  return { source_url: SOURCE, as_of, count: filings.length, filings };
}

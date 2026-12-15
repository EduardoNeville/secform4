// Institutional holders of one company, read from the site's own anonymous JSON
// feed that the /institution-holders/<cik>.html page loads (one request, no key).
import { postJson, htmlToText, squash, num, pct, normaliseCik, abs, bad } from '../lib.mjs';

const SITE = 'https://www.secform4.com';
const FEED = `${SITE}/jml_secform4/modules/ajax/getInstitutionHolders.php`;

export const input = {
  "type": "object",
  "additionalProperties": false,
  "required": ["cik"],
  "properties": {
    "symbol": { "type": "string", "description": "Stock ticker symbol for display context" },
    "cik": { "type": "string", "description": "SEC CIK number of the company (e.g. '320193' for Apple Inc)" },
    "name": { "type": "string", "description": "Company name for display context" },
    "shares_outstanding": { "type": "integer", "description": "Number of shares outstanding for ownership percentage calculation" }
  }
};

const list = (v) => (Array.isArray(v) ? v : []);

// A holder cell is HTML: the name anchor, then a <BR> with the holder's ticker.
function readHolder(cell) {
  const lines = htmlToText(cell).split('\n');
  const href = String(cell).match(/href="([^"]+)"/i)?.[1] ?? null;
  const ticker = squash(lines[1]);
  return {
    holder: squash(lines[0]) || null,
    holder_cik: href?.match(/\/(?:portfolio-holdings|institution-holders)\/(\d+)\.html/)?.[1] ?? null,
    holder_symbol: /^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker) ? ticker : null,
    holder_url: abs(href),
  };
}

// Upstream prints "2026-11-13<br>15:52:08".
function readTimestamp(cell) {
  const t = squash(htmlToText(cell).replace(/\n/g, ' '));
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) ? t : null;
}

const readPutCall = (v) => {
  const t = squash(v);
  return t && t !== '0' ? t : null;
};

export async function handler(input) {
  const cik = normaliseCik(input?.cik);
  const company = squash(input?.name) || null;
  const symbol = squash(input?.symbol) || null;
  const sharesOutstanding = input?.shares_outstanding;
  if (sharesOutstanding != null && !(Number.isInteger(sharesOutstanding) && sharesOutstanding > 0)) {
    throw bad('shares_outstanding must be a positive integer');
  }

  const data = await postJson(FEED, {
    args: { cik, name: company ?? '', symbol: symbol ?? '' },
    // The feed ignores `quarter` (verified live): it always returns the latest
    // reported quarter, so we ask for that rather than relabel older data.
    quarter: '',
    visibleList: [],
    rootPath: '',
    url: '/jml_secform4/modules/ajax/getInstitutionHolders.php',
    dir: 'institution-holders',
    linkPath: 'portfolio-holdings',
  });

  const holders = list(data.tableData).map((row) => {
    const shares = num(row.newShares);
    return {
      ...readHolder(row.holder),
      report_date_time: readTimestamp(row.report_date_time),
      shares,
      value: num(row.value),
      price: num(row.price),
      port_weight_pct: pct(row.portWeight),
      put_call: readPutCall(row.put_call),
      ...(sharesOutstanding
        ? { ownership_pct: shares === null ? null : Math.round((shares / sharesOutstanding) * 1e6) / 1e4 }
        : {}),
    };
  });

  const quarters = list(data.quarterList);
  const counts = list(data.holderCntList);
  const shareCounts = list(data.stockShareCntList);
  const flows = list(data.moneyflow);
  const histLen = Math.min(quarters.length, counts.length, shareCounts.length, flows.length);

  return {
    cik,
    company,
    symbol,
    current_quarter: data.currentQuarter ?? null,
    requested_quarter: null,
    shares_outstanding: sharesOutstanding ?? null,
    quarters: quarters.slice(0, histLen).map((quarter, i) => ({
      quarter,
      holder_count: num(counts[i]),
      stock_share_count: num(shareCounts[i]),
      money_flow: num(flows[i]),
    })),
    holders,
    holder_count: holders.length,
    source_url: `${SITE}/institution-holders/${cik}.html`,
  };
}

// 13F portfolio of one institution, read from the site's own anonymous JSON feed
// that the /portfolio-holdings/<cik>.html page loads (one request, no key).
import { postJson, htmlToText, squash, num, pct, normaliseCik, abs, bad } from '../lib.mjs';

const SITE = 'https://www.secform4.com';
const FEED = `${SITE}/jml_secform4/modules/ajax/getPortfolioHoldings.php`;

export const input = {
  "type": "object",
  "additionalProperties": false,
  "required": ["cik"],
  "properties": {
    "cik": { "type": "string", "description": "SEC CIK number of the institution (e.g. '1067983' for Berkshire Hathaway)" },
    "name": { "type": "string", "description": "Institution name for display context" },
    "quarter": { "type": "string", "description": "Specific quarter to query in format YYYYQn (e.g. '2025Q4'). Omitting returns the latest available quarter." }
  }
};

const list = (v) => (Array.isArray(v) ? v : []);

// '2025Q4' -> '2025-12-31'
function quarterToReportDate(raw) {
  const m = squash(raw).match(/^(\d{4})Q([1-4])$/i);
  if (!m) throw bad("quarter must look like '2025Q4' (YYYYQn)");
  return `${m[1]}-${['03-31', '06-30', '09-30', '12-31'][Number(m[2]) - 1]}`;
}

// A holding cell is HTML: the issuer anchor, then a <BR> with its ticker.
function readHolding(cell) {
  const lines = htmlToText(cell).split('\n');
  const href = String(cell).match(/href="([^"]+)"/i)?.[1] ?? null;
  const ticker = squash(lines[1]);
  return {
    holding: squash(lines[0]) || null,
    holding_cik: href?.match(/\/(?:institution-holders|portfolio-holdings)\/(\d+)\.html/)?.[1] ?? null,
    holding_symbol: /^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker) ? ticker : null,
    holding_url: abs(href),
  };
}

const readTimestamp = (v) => {
  const t = squash(v);
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) ? t : null;
};

const readPutCall = (v) => {
  const t = squash(v);
  return t && t !== '0' ? t : null;
};

export async function handler(input) {
  const cik = normaliseCik(input?.cik);
  const name = squash(input?.name) || null;
  const requestedQuarter = squash(input?.quarter) || null;
  const quarterArg = requestedQuarter ? quarterToReportDate(requestedQuarter) : '';

  const data = await postJson(FEED, {
    // The feed ignores `quarter` (verified live: identical tableData for a past
    // quarter) and always returns the latest one, so we report what it returns.
    args: { cik, name: name ?? '', symbol: '' },
    quarter: quarterArg,
    rootPath: '',
    url: '/jml_secform4/modules/ajax/getPortfolioHoldings.php',
    dir: 'portfolio-holdings',
    linkPath: 'institution-holders',
  });

  const holdings = list(data.tableData).map((row) => ({
    ...readHolding(row.holding),
    report_date_time: readTimestamp(htmlToText(row.report_date_time).replace(/\n/g, ' ')),
    shares: num(row.newShares),
    value: num(row.value),
    price: num(row.price),
    port_weight_pct: pct(row.portWeight),
    put_call: readPutCall(row.put_call),
  }));

  const quarters = list(data.quarterList);
  const values = list(data.valueHistory);
  const flows = list(data.moneyflow);
  const sp500 = list(data.sp500);
  const histLen = Math.min(quarters.length, values.length, flows.length, sp500.length);

  const summary = data.summary ?? {};
  const secLink = String(data.secLink ?? '').match(/href='([^']+)'/i)?.[1] ?? null;

  return {
    cik,
    name,
    current_quarter: data.currentQuarter ?? null,
    requested_quarter: requestedQuarter,
    summary: {
      manager: squash(summary.manager) || null,
      address: htmlToText(summary.address).replace(/\n/g, ', ') || null,
      report_date_time: readTimestamp(summary.report_date_time),
    },
    quarters: quarters.slice(0, histLen).map((quarter, i) => ({
      quarter,
      portfolio_value: num(values[i]),
      money_flow: num(flows[i]),
      sp500: num(sp500[i]),
    })),
    holdings,
    holding_count: holdings.length,
    filing_url: abs(secLink),
    source_url: `${SITE}/portfolio-holdings/${cik}.html`,
  };
}

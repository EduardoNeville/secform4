// Daily insider buy/sell counts plus buy/sell dollar volume since 2003-07-01.
// The visible /insider-buy-sell-ratios page is Pro-gated and carries no table, but
// the chart feed that page itself POSTs to is public and anonymous, so we read that.
import { ToolError, fetchDoc, num } from '../lib.mjs';

const SOURCE_URL = 'https://www.secform4.com/insider-buy-sell-ratios';
const FEED_URL = 'https://www.secform4.com/jml_secform4/ratios/getRatios.php';

export const input = { type: 'object', additionalProperties: true, properties: {} };

// Series meaning comes from the site's own chart code (finishGetRatios in
// secform4.min.js): [0]/[1] feed the filing-count chart, [2]/[3] the dollar-amount
// chart, buy first, each paired with the parallel `date` array.
function toPoints(buySells) {
  const { date } = buySells;
  const series = [buySells[0], buySells[1], buySells[2], buySells[3]];
  if (!Array.isArray(date) || !date.length) throw new ToolError('upstream_invalid', 'buy/sell feed has no date series');
  if (series.some((s) => !Array.isArray(s) || s.length !== date.length)) {
    throw new ToolError('upstream_invalid', 'buy/sell series are not aligned with their date series');
  }
  return date.map((d, i) => ({
    date: d,
    buy_count: num(series[0][i]),
    sell_count: num(series[1][i]),
    buy_amount: num(series[2][i]),
    sell_amount: num(series[3][i]),
  }));
}

function toMarketIndex(marketIndex, names) {
  if (!Array.isArray(names) || !names.length) throw new ToolError('upstream_invalid', 'market index has no names');
  const { date } = marketIndex;
  if (!Array.isArray(date) || !date.length) throw new ToolError('upstream_invalid', 'market index has no date series');
  const series = {};
  for (const [i, name] of names.entries()) {
    const values = marketIndex[i];
    if (!Array.isArray(values) || values.length !== date.length) {
      throw new ToolError('upstream_invalid', `market index series ${name} is not aligned with its date series`);
    }
    series[name] = values.map(num);
  }
  return { names: [...names], dates: [...date], series };
}

export async function handler(input) {
  // One request: the empty-body POST is what the ratios page issues itself.
  const doc = await fetchDoc(FEED_URL, { method: 'POST', accept: 'application/json' });
  let feed;
  try {
    feed = JSON.parse(doc.text);
  } catch {
    throw new ToolError('upstream_invalid', 'ratios feed returned a non-JSON body');
  }
  if (!feed?.buySells) throw new ToolError('upstream_changed', 'ratios feed has no buySells series');
  const points = toPoints(feed.buySells);
  return {
    source_url: SOURCE_URL,
    as_of: points.at(-1).date,
    point_count: points.length,
    points,
    market_index: toMarketIndex(feed.marketIndex, feed.marketIndexName),
  };
}

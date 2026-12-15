// Offline checks for the table parser and the fetch cache/queue. No network:
// live shape tests live in smoke.mjs.
import assert from 'node:assert/strict';
import { fetchDoc, parseTransactionFlowTable } from '../lib.mjs';

const FLOW_HEADER = [
  'Transaction<br>Date', 'Reported<br>DateTime', 'Company', 'Symbol', 'Insider<br>Relationship',
  'Shares<br>Traded', 'Average<br>Price', 'Total<br>Amount', 'Shares<br>Owned', 'Filing',
];

const flowHtml = (rows, header = FLOW_HEADER) =>
  `<table><thead><tr>${header.map((h) => `<td>${h}</td>`).join('')}</tr></thead><tbody>` +
  `${rows.map((cells) => `<tr>${cells.map((c) => (c === null ? '<td/>' : `<td>${c}</td>`)).join('')}</tr>`).join('')}</tbody></table>`;

const BUY_ROW = [
  '2026-06-17<br>Purchase',
  '2026-06-18<br>1:21 pm',
  '<a href="/insider-trading/1617242.htm">Kearny Financial Corp.</a>',
  "<span class='chart-summary'>KRNY<br> <a class='yahooLink' href='#S1'> <img alt='chart' src='/x.png'></a></span>",
  '<a href="/insider-trading/1310881.htm">Fields Curtland E</a><br><span class="pos">Director</span>',
  '8,550', '$8.3656', '$71,526', '43,200<br><span class="ownership">(Direct)</span>',
  '<a rel="nofollow" href="/filings/1617242/0001310881-26-000008.htm">View</a>',
];
const SALE_ROW = [
  '2026-06-16<br>Sale',
  '2026-06-18<br>3:53 pm',
  '<a href="/insider-trading/1957892.htm">StepStone Private Infrastructure Fund</a>',
  null,
  '<a href="/insider-trading/1502287.htm">StepStone Group LP</a><br><span class="pos">10% Owner</span>',
  '275,536', '$15.62', '$4,303,817', '0<br><span class="ownership">(Direct)</span>',
  '<a rel="nofollow" href="/filings/1957892/0001193125-26-275761.htm">View</a>',
];

const upstreamChanged = (err) => err.code === 'upstream_changed';

// Parser: the live 10-column table maps to the documented fields.
{
  const [buy] = parseTransactionFlowTable(flowHtml([BUY_ROW]), 'buys');
  assert.deepEqual(buy, {
    reported_at: '2026-06-18T13:21:00',
    direction: 'Buy',
    company: 'Kearny Financial Corp.',
    symbol: 'KRNY',
    company_cik: '1617242',
    insider: 'Fields Curtland E',
    insider_cik: '1310881',
    role: 'Director',
    total_amount: 71526,
    shares: 8550,
    share_price: 8.3656,
    shares_owned: 43200,
    filing_url: 'https://www.secform4.com/filings/1617242/0001310881-26-000008.htm',
  });

  // A bare `<td/>` symbol cell must not swallow the next column.
  const [sale] = parseTransactionFlowTable(flowHtml([SALE_ROW]), 'sales');
  assert.equal(sale.direction, 'Sale');
  assert.equal(sale.symbol, null);
  assert.equal(sale.role, '10% Owner');
  assert.equal(sale.shares_owned, 0);
}

// Parser: a mismatched header, reordered columns, short row or unknown label all
// raise upstream_changed instead of returning shifted rows.
{
  const oldHeader = ['Reported<br>DateTime', 'Company<br>Symbol', 'Insider<br>Relationship', 'Total<br>Amount'];
  assert.throws(() => parseTransactionFlowTable(flowHtml([BUY_ROW], oldHeader), 'buys'), upstreamChanged);
  assert.throws(() => parseTransactionFlowTable('<html><body>no table</body></html>', 'buys'), upstreamChanged);

  const swapped = [...FLOW_HEADER];
  [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.throws(() => parseTransactionFlowTable(flowHtml([BUY_ROW], swapped), 'buys'), upstreamChanged);
  assert.throws(() => parseTransactionFlowTable(flowHtml([BUY_ROW.slice(0, -1)]), 'buys'), upstreamChanged);
  assert.throws(
    () => parseTransactionFlowTable(flowHtml([['2026-06-17<br>Gift', ...BUY_ROW.slice(1)]]), 'buys'),
    upstreamChanged
  );
}

const realFetch = globalThis.fetch;
const realNow = Date.now;
try {
  // LRU: 100 cached responses, least recently used is evicted.
  let now = realNow() - 10_000_000;
  Date.now = () => {
    now += 1000;
    return now;
  };
  let fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls += 1;
    return new Response(`doc:${url}`, { status: 200, headers: { 'content-type': 'text/html' } });
  };
  const base = 'http://93.184.216.34/lru-';
  for (let i = 1; i <= 100; i += 1) await fetchDoc(`${base}${i}`);
  assert.equal(fetchCalls, 100);
  await fetchDoc(`${base}1`); // touch: URL 1 becomes most recently used
  await fetchDoc(`${base}101`); // evicts URL 2
  assert.equal(fetchCalls, 101);
  await fetchDoc(`${base}1`);
  await fetchDoc(`${base}101`);
  assert.equal(fetchCalls, 101, 'recently used entries stay cached');
  await fetchDoc(`${base}2`);
  assert.equal(fetchCalls, 102, 'least recently used entry was evicted');

  Date.now = realNow;

  // Single-flight: identical concurrent fetches share one request.
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return new Response('shared', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  const url = 'http://93.184.216.34/single-flight';
  const docs = await Promise.all([fetchDoc(url), fetchDoc(url), fetchDoc(url)]);
  assert.equal(calls, 1);
  assert.equal(docs[0], docs[1]);
  assert.equal(docs[1], docs[2]);

  // Pacing: concurrent fetches for different URLs queue behind the 1 s gap.
  const times = [];
  globalThis.fetch = async () => {
    times.push(Date.now());
    return new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  await Promise.all([
    fetchDoc('http://93.184.216.34/pace-a'),
    fetchDoc('http://93.184.216.34/pace-b'),
  ]);
  assert.equal(times.length, 2);
  assert.ok(times[1] - times[0] >= 900, `fetches were ${times[1] - times[0]} ms apart`);
} finally {
  globalThis.fetch = realFetch;
  Date.now = realNow;
}

console.log('unit ok');

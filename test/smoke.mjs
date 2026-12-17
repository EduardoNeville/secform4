// Live smoke test: one upstream request per handler, in-process, asserting the
// shape of what comes back. `lib.mjs` caches and paces, so the whole run stays
// under a minute.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { HANDLERS } from '../handler.mjs';

const H = (id) => HANDLERS[`secform4--~${id}`];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const isStr = (v) => typeof v === 'string' && v.length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isDate = (v) => typeof v === 'string' && ISO_DATE.test(v);
const isUrl = (v) => typeof v === 'string' && v.startsWith('https://www.secform4.com/');

// Typed output: no raw HTML, no undefined slots, no NaN/Infinity that would
// silently become null on the wire.
function assertTyped(value, path) {
  if (typeof value === 'string') {
    assert.ok(!value.includes('<'), `${path} leaked HTML: ${value.slice(0, 60)}`);
    assert.notEqual(value, 'undefined', `${path} is the literal string undefined`);
  } else if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `${path} is not a finite number`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => assertTyped(v, `${path}[${i}]`));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assert.notEqual(v, undefined, `${path}.${k} is undefined`);
      assertTyped(v, `${path}.${k}`);
    }
  } else {
    assert.ok(value === null || typeof value === 'boolean', `${path} is ${typeof value}`);
  }
}
const assertOutput = (data) => {
  assert.ok(data && typeof data === 'object', 'handler must return an object');
  assert.ok(!JSON.stringify(data).includes('undefined'), 'JSON round-trip contains undefined');
  assertTyped(data, 'data');
};

const assertTransaction = (t, where) => {
  assert.ok(isDate(t.trade_date), `${where}: trade_date is not ISO: ${t.trade_date}`);
  assert.ok(ISO_LOCAL.test(t.reported_at ?? ''), `${where}: reported_at is not ISO local time: ${t.reported_at}`);
  assert.ok(t.type === 'Purchase' || t.type === 'Sale', `${where}: type is ${t.type}`);
  assert.ok(isUrl(t.filing_url), `${where}: filing_url is not absolute: ${t.filing_url}`);
};

const cases = [
  {
    name: 'get_company_insider_trading',
    run: () => H('get_company_insider_trading')({ cik: '320193' }),
    check(d) {
      assert.equal(d.cik, '320193');
      assert.ok(isStr(d.company), 'company must be non-empty');
      assert.ok(isStr(d.symbol));
      assert.ok(d.transactions.length > 0, 'needs transactions');
      d.transactions.forEach((t, i) => assertTransaction(t, `row ${i}`));
    },
  },
  {
    name: 'search_by_ticker',
    run: () => H('search')({ query: 'AAPL' }),
    check(d) {
      assert.equal(d.matched.ticker, 'AAPL');
      assert.equal(d.matched.cik, '320193');
      assert.ok(isStr(d.company));
      assert.ok(d.transactions.length > 0, 'needs transactions');
      d.transactions.forEach((t, i) => assertTransaction(t, `row ${i}`));
    },
  },
  {
    name: 'search_by_cik',
    run: () => H('search')({ query: '320193' }),
    check(d) {
      assert.equal(d.cik, '320193');
      assert.equal(d.matched.ticker, 'AAPL', 'a CIK query must still resolve to the company');
      assert.ok(d.transactions.length > 0, 'needs transactions');
      d.transactions.forEach((t, i) => assertTransaction(t, `row ${i}`));
    },
  },
  {
    name: 'get_insider_buys',
    run: () => H('get_insider_buys')({}),
    check(d) {
      assert.ok(d.transactions.length > 5, 'needs > 5 rows');
      d.transactions.forEach((t, i) => {
        const at = `row ${i}`;
        assert.equal(t.direction, 'Buy', `${at}: direction is ${t.direction}`);
        assert.ok(isNum(t.total_amount), `${at}: total_amount is not numeric: ${t.total_amount}`);
        assert.ok(ISO_LOCAL.test(t.reported_at ?? ''), `${at}: reported_at is not ISO local time: ${t.reported_at}`);
        assert.ok(isUrl(t.filing_url), `${at}: filing_url is not absolute: ${t.filing_url}`);
      });
    },
  },
  {
    name: 'get_insider_sales',
    run: () => H('get_insider_sales')({}),
    check(d) {
      assert.ok(d.transactions.length > 5, 'needs > 5 rows');
      d.transactions.forEach((t, i) => {
        const at = `row ${i}`;
        assert.equal(t.direction, 'Sale', `${at}: direction is ${t.direction}`);
        assert.ok(isNum(t.total_amount), `${at}: total_amount is not numeric: ${t.total_amount}`);
        assert.ok(ISO_LOCAL.test(t.reported_at ?? ''), `${at}: reported_at is not ISO local time: ${t.reported_at}`);
        assert.ok(isUrl(t.filing_url), `${at}: filing_url is not absolute: ${t.filing_url}`);
      });
    },
  },
  {
    name: 'get_significant_insider_buys',
    run: () => H('get_significant_insider_buys')({}),
    check(d) {
      // Same row shape as get_insider_buys, filtered upstream to larger amounts.
      assert.ok(d.transactions.length > 5, 'needs > 5 rows');
      d.transactions.forEach((t, i) => {
        const at = `row ${i}`;
        assert.equal(t.direction, 'Buy', `${at}: direction is ${t.direction}`);
        assert.ok(isNum(t.total_amount), `${at}: total_amount is not numeric: ${t.total_amount}`);
        assert.ok(ISO_LOCAL.test(t.reported_at ?? ''), `${at}: reported_at is not ISO local time: ${t.reported_at}`);
        assert.ok(isUrl(t.filing_url), `${at}: filing_url is not absolute: ${t.filing_url}`);
      });
    },
  },
  {
    name: 'get_stock_options',
    run: () => H('get_stock_options')({}),
    check(d) {
      assert.ok(d.transactions.length > 20, 'needs > 20 rows');
      const dated = d.transactions.filter((t) => t.trade_date !== null);
      assert.ok(dated.length > 20, 'needs > 20 rows with a trade date');
      d.transactions.forEach((t, i) => {
        const at = `row ${i}`;
        assert.ok(isStr(t.type), `${at}: type is empty`);
        // The page prints a handful of rows (type "Ownership") with no trade date at all.
        assert.ok(t.trade_date === null || isDate(t.trade_date), `${at}: trade_date is not ISO: ${t.trade_date}`);
      });
    },
  },
  {
    name: 'get_insider_buy_sell_ratios',
    run: () => H('get_insider_buy_sell_ratios')({}),
    check(d) {
      assert.ok(d.point_count > 5000, `point_count is ${d.point_count}`);
      assert.equal(d.point_count, d.points.length);
      assert.equal(d.points[0].date, '2003-07-01');
      const last = d.points.at(-1);
      assert.ok(isNum(last.buy_count) && isNum(last.sell_count), 'last point needs numeric counts');
      assert.ok(d.market_index.names.includes('SP500'), `market_index names: ${d.market_index.names}`);
      const keySet = (p) => Object.keys(p).sort().join(',');
      assert.equal(new Set(d.points.map(keySet)).size, 1, 'points must share one key set');
    },
  },
  {
    name: 'get_13d_filings',
    run: () => H('get_13d_filings')({}),
    check(d) {
      assert.ok(d.count >= 1 && d.filings.length === d.count, 'needs filings');
      for (const [i, f] of d.filings.entries()) {
        assert.equal(f.type, '13D', `row ${i}: type is ${f.type}`);
        assert.ok(ISO_LOCAL.test(f.reported_at ?? ''), `row ${i}: reported_at is not ISO: ${f.reported_at}`);
        assert.ok(f.percent_owned === null || isNum(f.percent_owned), `row ${i}: percent_owned is ${f.percent_owned}`);
      }
    },
  },
  {
    name: 'get_13g_filings',
    run: () => H('get_13g_filings')({}),
    check(d) {
      assert.ok(d.count >= 1 && d.filings.length === d.count, 'needs filings');
      for (const [i, f] of d.filings.entries()) {
        assert.equal(f.type, '13G', `row ${i}: type is ${f.type}`);
        assert.ok(ISO_LOCAL.test(f.reported_at ?? ''), `row ${i}: reported_at is not ISO: ${f.reported_at}`);
        assert.ok(f.percent_owned === null || isNum(f.percent_owned), `row ${i}: percent_owned is ${f.percent_owned}`);
      }
    },
  },
  {
    name: 'get_institution_holders',
    run: () => H('get_institution_holders')({ cik: '320193' }),
    check(d) {
      assert.equal(d.cik, '320193');
      assert.ok(d.holder_count > 50, `holder_count is ${d.holder_count}`);
      assert.equal(d.holder_count, d.holders.length);
      assert.ok(d.quarters.length > 0, 'needs quarter history');
      for (const [i, h] of d.holders.entries()) {
        assert.ok(STAMP.test(h.report_date_time ?? ''), `row ${i}: report_date_time is ${h.report_date_time}`);
        assert.ok(isNum(h.shares), `row ${i}: shares is ${h.shares}`);
      }
    },
  },
  {
    name: 'get_hedge_fund_portfolio',
    run: () => H('get_hedge_fund_portfolio')({ cik: '1067983' }),
    check(d) {
      assert.equal(d.cik, '1067983');
      assert.ok(d.holding_count > 5, `holding_count is ${d.holding_count}`);
      assert.equal(d.holding_count, d.holdings.length);
      assert.ok(isStr(d.summary.manager), 'summary.manager must be non-empty');
      assert.ok(d.quarters.length > 0, 'needs quarter history');
    },
  },
];

// One live request through the HTTP surface: spawn the server on an ephemeral
// port and assert the /v1/run success envelope.
async function httpEnvelopeCheck() {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const port = await new Promise((resolve, reject) => {
      let out = '';
      const cleanup = () => {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        child.stderr.off('data', onData);
        child.off('exit', onExit);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`server did not listen within 10 s: ${out}`));
      }, 10_000);
      const onData = (chunk) => {
        out += chunk;
        const match = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
        if (match) {
          cleanup();
          resolve(Number(match[1]));
        }
      };
      const onExit = (code, signal) => {
        cleanup();
        reject(new Error(`server exited before listening (code ${code}, signal ${signal}): ${out}`));
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('exit', onExit);
    });
    const res = await fetch(`http://127.0.0.1:${port}/v1/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: 'secform4--~get_insider_buys', input: {} }),
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.deepEqual(Object.keys(body).sort(), ['data', 'endpoint', 'ok']);
    assert.equal(body.ok, true);
    assert.equal(body.endpoint, 'secform4--~get_insider_buys');
    assert.ok(Array.isArray(body.data?.transactions), 'data.transactions must be an array');
    assert.ok(body.data.transactions.length > 5, 'needs > 5 rows');
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
  }
}

let passed = 0;
const failures = [];

for (const { name, run, check } of cases) {
  try {
    const data = await run();
    assertOutput(data);
    check(data);
    passed += 1;
  } catch (err) {
    failures.push(name);
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

try {
  await httpEnvelopeCheck();
  passed += 1;
} catch (err) {
  failures.push('http_envelope');
  console.error(`FAIL http_envelope: ${err.message}`);
}

if (failures.length) {
  console.error(`\n${failures.length} of ${cases.length + 1} checks failed: ${failures.join(', ')}`);
  process.exit(1);
}

console.log(`\n${passed} ok`);

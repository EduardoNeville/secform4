// Offline checks for the table parser, the fetch cache/queue and the SSRF guard.
// No network: live shape tests live in smoke.mjs.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import zlib from 'node:zlib';
import { FETCH_TIMEOUT_MS, fetchDoc, parseTransactionFlowTable, resolvePublicUrl } from '../lib.mjs';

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

const realHttpRequest = http.request;
const realHttpsRequest = https.request;
const realLookup = dns.lookup;
const realNow = Date.now;

// Minimal stand-in for http(s).request so the fetch/cache tests stay offline.
function stubRequest(handler) {
  return (options, onResponse) => {
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.write = () => true;
    req.destroy = (err) => {
      if (err) queueMicrotask(() => req.emit('error', err));
    };
    req.end = () => {
      queueMicrotask(async () => {
        try {
          const out = await handler(options);
          const res = Readable.from([Buffer.from(out.body ?? '')]);
          res.statusCode = out.status ?? 200;
          res.headers = out.headers ?? {};
          onResponse(res);
        } catch (err) {
          req.emit('error', err);
        }
      });
    };
    return req;
  };
}

try {
  // LRU: 100 cached responses, least recently used is evicted.
  let now = realNow() - 10_000_000;
  Date.now = () => {
    now += 1000;
    return now;
  };
  let fetchCalls = 0;
  http.request = stubRequest((options) => {
    fetchCalls += 1;
    return { body: `doc:${options.hostname}${options.path}` };
  });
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
  http.request = stubRequest(async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { body: 'shared' };
  });
  const url = 'http://93.184.216.34/single-flight';
  const docs = await Promise.all([fetchDoc(url), fetchDoc(url), fetchDoc(url)]);
  assert.equal(calls, 1);
  assert.equal(docs[0], docs[1]);
  assert.equal(docs[1], docs[2]);

  // Pacing: concurrent fetches for different URLs queue behind the 1 s gap.
  const times = [];
  http.request = stubRequest(() => {
    times.push(Date.now());
    return { body: 'ok' };
  });
  await Promise.all([
    fetchDoc('http://93.184.216.34/pace-a'),
    fetchDoc('http://93.184.216.34/pace-b'),
  ]);
  assert.equal(times.length, 2);
  assert.ok(times[1] - times[0] >= 900, `fetches were ${times[1] - times[0]} ms apart`);

  // Advancing fake clock keeps the pacing queue from sleeping between SSRF cases.
  // 1 s per tick still clears the 1 s pacing gap while leaving the default 8 s
  // fetch budget room for a two-hop redirect.
  let fakeNow = realNow();
  Date.now = () => (fakeNow += 1000);

  // SSRF guard: public allowed; loopback/private/link-local/CGNAT/metadata/
  // multicast addresses and non-http schemes rejected.
  dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  {
    const target = await resolvePublicUrl('https://example.test/path');
    assert.equal(target.address, '93.184.216.34');
    assert.equal(target.family, 4);
    assert.equal(target.url.href, 'https://example.test/path');
  }
  const blocked = [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254',
    '100.64.0.1', '224.0.0.1', '::1', 'fe80::1', 'fc00::1', '::ffff:10.0.0.1',
  ];
  for (const ip of blocked) {
    const literal = ip.includes(':') ? `[${ip}]` : ip;
    await assert.rejects(resolvePublicUrl(`http://${literal}/`), (err) => err.code === 'blocked_target');
  }
  await assert.rejects(resolvePublicUrl('ftp://example.test/'), (err) => err.code === 'invalid_input');
  dns.lookup = async () => [{ address: '10.0.0.5', family: 4 }];
  await assert.rejects(resolvePublicUrl('https://private.test/'), (err) => err.code === 'blocked_target');

  // Rebinding: lookup returns a public IP first and a private IP afterwards; the
  // fetch resolves once and connects to the first pinned address.
  {
    let lookups = 0;
    dns.lookup = async () => {
      lookups += 1;
      return [{ address: lookups === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
    };
    let captured;
    http.request = stubRequest((options) => {
      captured = options;
      return { body: 'rebound' };
    });
    const doc = await fetchDoc('http://rebind.test/start', { cacheTtlMs: 0 });
    assert.equal(doc.text, 'rebound');
    assert.equal(lookups, 1, 'hostname resolved exactly once');
    assert.equal(captured.hostname, 'rebind.test');
    assert.equal(captured.headers.host, 'rebind.test');
    const pinned = await new Promise((resolve, reject) => {
      captured.lookup('rebind.test', { all: true }, (err, addrs) => (err ? reject(err) : resolve(addrs)));
    });
    assert.deepEqual(pinned, [{ address: '93.184.216.34', family: 4 }]);
    const single = await new Promise((resolve, reject) => {
      captured.lookup('rebind.test', {}, (err, address, family) => (err ? reject(err) : resolve({ address, family })));
    });
    assert.deepEqual(single, { address: '93.184.216.34', family: 4 });
  }

  // TLS keeps SNI and certificate identity on the original hostname, not the IP.
  {
    let captured;
    https.request = (options, onResponse) => {
      captured = options;
      const req = new EventEmitter();
      req.setTimeout = () => req;
      req.write = () => true;
      req.destroy = () => {};
      req.end = () => queueMicrotask(() => {
        const res = Readable.from([Buffer.from('tls-ok')]);
        res.statusCode = 200;
        res.headers = {};
        onResponse(res);
      });
      return req;
    };
    dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
    const doc = await fetchDoc('https://tls.test/page', { cacheTtlMs: 0 });
    assert.equal(doc.text, 'tls-ok');
    assert.equal(captured.hostname, 'tls.test');
    assert.equal(captured.servername, 'tls.test');
    assert.equal(captured.headers.host, 'tls.test');
  }

  // Upstream always gzips; the request path decodes content-encoding like fetch did.
  {
    dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
    http.request = stubRequest(() => ({
      body: zlib.gzipSync('{"ok":true}'),
      headers: { 'content-encoding': 'gzip', 'content-type': 'application/json' },
    }));
    const doc = await fetchDoc('http://gzip.test/feed', { accept: 'application/json', cacheTtlMs: 0 });
    assert.equal(doc.text, '{"ok":true}');
    assert.equal(doc.contentType, 'application/json');
  }

  // Redirects: a public hop is re-resolved and followed; a private hop is blocked
  // before any connection is made.
  {
    const seen = [];
    dns.lookup = async (hostname) => [{ address: hostname === 'a.test' ? '93.184.216.34' : '93.184.216.35', family: 4 }];
    http.request = stubRequest((options) => {
      seen.push(`${options.hostname}${options.path}`);
      if (options.hostname === 'a.test') return { status: 302, headers: { location: 'http://b.test/next' } };
      return { body: 'final' };
    });
    const doc = await fetchDoc('http://a.test/start', { cacheTtlMs: 0 });
    assert.equal(doc.text, 'final');
    assert.equal(doc.finalUrl, 'http://b.test/next');
    assert.deepEqual(seen, ['a.test/start', 'b.test/next']);

    const lookups = [];
    dns.lookup = async (hostname) => {
      lookups.push(hostname);
      return [{ address: hostname === 'public.test' ? '93.184.216.34' : '127.0.0.1', family: 4 }];
    };
    let requests = 0;
    http.request = stubRequest(() => {
      requests += 1;
      return { status: 302, headers: { location: 'http://private.test/secret' } };
    });
    await assert.rejects(fetchDoc('http://public.test/start', { cacheTtlMs: 0 }), (err) => err.code === 'blocked_target');
    assert.equal(requests, 1, 'blocked redirect target was never requested');
    assert.deepEqual(lookups, ['public.test', 'private.test']);
  }
} finally {
  http.request = realHttpRequest;
  https.request = realHttpsRequest;
  dns.lookup = realLookup;
  Date.now = realNow;
}

// Timeout budget: real timers, with Date.now shifted by a constant so pacing
// state left behind by the fake-clock block above is in the past. A constant
// shift keeps deadline math and elapsed measurements in real time while
// leaving setTimeout real.
{
  let shift = 1_000_000_000;
  Date.now = () => realNow() + shift;
  const skipPacing = () => {
    shift += 5_000;
  };
  try {
    // Search makes two fetches plus two 1 s pacing waits; keep it under the
    // gateway's 25 s per-backend ceiling.
    assert.ok(FETCH_TIMEOUT_MS * 2 + 2000 < 25_000, `search worst case ${FETCH_TIMEOUT_MS * 2 + 2000} ms`);

    dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];

    // A stalled response (no headers) rejects with fetch_failure inside the
    // budget and destroys the in-flight request.
    {
      let attempted = false;
      let destroyed = false;
      http.request = () => {
        const req = new EventEmitter();
        req.setTimeout = () => req;
        req.write = () => true;
        req.destroy = () => {
          destroyed = true;
        };
        req.end = () => {
          attempted = true;
        };
        return req;
      };
      skipPacing();
      const started = realNow();
      await assert.rejects(
        fetchDoc('http://stall.test/hang', { cacheTtlMs: 0, timeoutMs: 120 }),
        (err) => err.code === 'fetch_failure'
      );
      const elapsed = realNow() - started;
      assert.ok(attempted && destroyed, 'stalled request was attempted and destroyed');
      assert.ok(elapsed >= 80 && elapsed < 700, `stalled fetch rejected after ${elapsed} ms`);
    }

    // Redirect chain shares one deadline: first hop answers 302 immediately, the
    // second hop's DNS lookup spends half the budget, then the second hop hangs.
    // Independent per-hop timers would take ~2x the budget.
    {
      let requests = 0;
      dns.lookup = async (hostname) => {
        if (hostname === 'b.test') await new Promise((r) => setTimeout(r, 300));
        return [{ address: hostname === 'a.test' ? '93.184.216.34' : '93.184.216.35', family: 4 }];
      };
      http.request = (options, onResponse) => {
        requests += 1;
        const req = new EventEmitter();
        req.setTimeout = () => req;
        req.write = () => true;
        req.destroy = () => {};
        req.end = () => {
          if (options.hostname !== 'a.test') return; // second hop hangs
          queueMicrotask(() => {
            const res = Readable.from([Buffer.from('')]);
            res.statusCode = 302;
            res.headers = { location: 'http://b.test/next' };
            onResponse(res);
          });
        };
        return req;
      };
      skipPacing();
      const started = realNow();
      await assert.rejects(
        fetchDoc('http://a.test/start', { cacheTtlMs: 0, timeoutMs: 600 }),
        (err) => err.code === 'fetch_failure'
      );
      const elapsed = realNow() - started;
      assert.equal(requests, 2);
      assert.ok(elapsed >= 550 && elapsed < 800, `redirect chain rejected after ${elapsed} ms`);
    }

    // A hung DNS lookup is bounded by the same fetch budget and rejects with
    // dns_failure instead of waiting on the resolver forever.
    {
      dns.lookup = () => new Promise(() => {});
      skipPacing();
      const started = realNow();
      await assert.rejects(
        fetchDoc('http://dns-hang.test/hang', { cacheTtlMs: 0, timeoutMs: 150 }),
        (err) => err.code === 'dns_failure'
      );
      const elapsed = realNow() - started;
      assert.ok(elapsed >= 100 && elapsed < 700, `dns timeout rejected after ${elapsed} ms`);
    }

    // Deadline-aware pacing: a fetch queued behind the 1 s gap with a shorter
    // budget fails with fetch_failure instead of waiting past its budget, and
    // leaves the pacing watermark intact for the next fetch.
    {
      const calls = [];
      dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
      http.request = stubRequest(() => {
        calls.push(realNow());
        return { body: 'paced' };
      });
      skipPacing();
      const first = await fetchDoc('http://pace.test/a', { cacheTtlMs: 0 });
      assert.equal(first.text, 'paced');
      const firstAt = calls[0];

      const started = realNow();
      await assert.rejects(
        fetchDoc('http://pace.test/b', { cacheTtlMs: 0, timeoutMs: 120 }),
        (err) => err.code === 'fetch_failure'
      );
      assert.ok(realNow() - started < 500, 'over-budget paced fetch failed inside its budget');
      assert.equal(calls.length, 1, 'over-budget fetch never reached the origin');

      const later = await fetchDoc('http://pace.test/c', { cacheTtlMs: 0, timeoutMs: FETCH_TIMEOUT_MS });
      assert.equal(later.text, 'paced');
      assert.equal(calls.length, 2);
      const gap = calls[1] - firstAt;
      assert.ok(gap >= 900 && gap < 1500, `next fetch waited ${gap} ms after the last origin call`);
    }
  } finally {
    http.request = realHttpRequest;
    https.request = realHttpsRequest;
    dns.lookup = realLookup;
    Date.now = realNow;
  }
}

console.log('unit ok');

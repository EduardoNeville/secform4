// Shared plumbing for the secform4 handlers: HTTP fetch with an IP-pinned SSRF
// guard, a small TTL cache so repeated calls (and the smoke test) do not hammer
// the origin, and the HTML table reader used by every endpoint. No npm deps.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import zlib from 'node:zlib';

const UA = 'OpenoidBot/0.1 (+https://openoid.eduardoneville.com)';
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 100; // LRU: 100 full upstream documents (measured ~40-120 KB each)
// Absolute per-fetch budget: redirects, pacing wait and the body read all share
// it. Two-fetch `search` plus two 1 s pacing waits stays ~18 s, under the
// gateway's 25 s per-backend ceiling.
export const FETCH_TIMEOUT_MS = 8_000;

export class ToolError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export const bad = (msg) => new ToolError('invalid_input', msg);

// ---------------------------------------------------------------- SSRF guard
function isPrivateIp(ip) {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }
  const low = ip.toLowerCase();
  if (low === '::1' || low === '::') return true;
  if (low.startsWith('fe80') || low.startsWith('fc') || low.startsWith('fd')) return true;
  const mapped = low.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  // WHATWG URL normalises ::ffff:10.0.0.1 to ::ffff:a00:1.
  const mappedHex = low.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIp([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
  }
  return false;
}

// Invariant: each hop resolves the hostname once, connects to that pinned IP via
// a custom lookup, and any redirect hop is resolved and validated again before use.
// `dns.lookup` has no AbortSignal, so the lookup races the shared fetch deadline.
export async function resolvePublicUrl(raw, { deadline = Date.now() + FETCH_TIMEOUT_MS } = {}) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    throw bad('not an absolute http(s) URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw bad('only http and https are allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  if (literal) {
    if (isPrivateIp(host)) throw new ToolError('blocked_target', `refusing to fetch private address ${host}`);
    return { url: u, address: host, family: literal };
  }
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new ToolError('dns_failure', `dns lookup for ${host} timed out`);
  const lookup = dns.lookup(host, { all: true });
  const addrs = await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new ToolError('dns_failure', `dns lookup for ${host} timed out`));
    }, remaining);
    const settle = (fn) => (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    lookup.then(
      settle(resolve),
      settle(() => reject(new ToolError('dns_failure', `cannot resolve ${host}`)))
    );
  });
  const blocked = addrs.find((a) => isPrivateIp(a.address));
  if (blocked) throw new ToolError('blocked_target', `refusing to fetch private address ${blocked.address}`);
  if (!addrs.length) throw new ToolError('dns_failure', `cannot resolve ${host}`);
  return { url: u, address: addrs[0].address, family: addrs[0].family };
}

// ---------------------------------------------------------------- fetch + cache
const cache = new Map();
const inFlight = new Map();
let lastCallAt = 0;
let paceQueue = Promise.resolve();

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    cache.delete(key);
    return null;
  }
  // Refresh recency: the oldest insertion is the least recently used.
  cache.delete(key);
  cache.set(key, entry);
  return entry.doc;
}

function cacheSet(key, doc, ttlMs) {
  cache.delete(key);
  cache.set(key, { doc, expires: Date.now() + ttlMs });
  while (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
}

// robots.txt asks crawlers for Crawl-delay 10. We issue one request per handler
// call, so a 1s floor between live origin requests is polite without stalling.
// Serialising the wait on a queue keeps concurrent callers from racing the gap.
// A queued caller whose deadline cannot cover the whole gap gives up instead of
// waiting past its budget; lastCallAt is left untouched so the floor still holds.
async function pace(deadline) {
  const turn = paceQueue.then(async () => {
    const wait = 1000 - (Date.now() - lastCallAt);
    if (wait > 0) {
      const remaining = deadline - Date.now();
      if (remaining <= wait) {
        if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
        throw new ToolError('fetch_failure', 'fetch timed out waiting for origin pacing');
      }
      await new Promise((r) => setTimeout(r, wait));
    }
    lastCallAt = Date.now();
  });
  paceQueue = turn.catch(() => {});
  return turn;
}

function decoderFor(encoding) {
  const enc = String(encoding || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean).pop();
  if (enc === 'gzip' || enc === 'x-gzip') return zlib.createGunzip();
  if (enc === 'deflate') return zlib.createInflate();
  if (enc === 'br') return zlib.createBrotliDecompress();
  return null;
}

function readCapped(stream, maxBytes, onLimit) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    let done = false;
    const chunks = [];
    const finish = () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    stream.on('data', (chunk) => {
      if (done) return;
      const take = chunk.subarray(0, Math.max(0, maxBytes - bytes));
      if (take.length) {
        chunks.push(Buffer.from(take));
        bytes += take.length;
      }
      if (bytes >= maxBytes) {
        finish();
        onLimit?.();
        stream.destroy();
      }
    });
    stream.on('end', finish);
    stream.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

function pinnedLookup(address, family) {
  return (hostname, options, callback) => {
    if (options?.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

function requestOnce(target, { method, body, accept, timeoutMs, maxBytes }) {
  const host = target.url.hostname.replace(/^\[|\]$/g, '');
  const headers = { 'user-agent': UA, accept, host: target.url.host };
  if (body) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = Buffer.byteLength(body);
  }
  const options = {
    hostname: host,
    port: target.url.port || undefined,
    path: target.url.pathname + target.url.search,
    method,
    headers,
    lookup: pinnedLookup(target.address, target.family),
  };
  if (target.url.protocol === 'https:' && !isIP(host)) options.servername = host;
  const mod = target.url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const succeed = (value) => settle(resolve, value);
    const fail = (err) => settle(reject, err instanceof ToolError ? err : new ToolError('fetch_failure', `${err.name}: ${err.message}`));
    const req = mod.request(options, (res) => {
      const location = res.headers.location;
      if (REDIRECT_CODES.has(res.statusCode) && location) {
        res.resume();
        succeed({ redirect: location, status: res.statusCode });
        return;
      }
      const decoder = decoderFor(res.headers['content-encoding']);
      let stream = res;
      if (decoder) {
        res.on('error', (err) => decoder.destroy(err));
        res.pipe(decoder);
        stream = decoder;
      }
      readCapped(stream, maxBytes, () => {
        decoder?.destroy();
        res.destroy();
      }).then(
        (text) => succeed({ status: res.statusCode, contentType: res.headers['content-type'] || '', text }),
        (err) => fail(err)
      );
    });
    // One absolute timer covers connect, headers and the full body read.
    timer = setTimeout(() => {
      const err = new ToolError('fetch_failure', `request timed out after ${timeoutMs} ms`);
      fail(err);
      req.destroy(err);
    }, timeoutMs);
    req.on('error', fail);
    if (body) req.write(body);
    req.end();
  });
}

export async function fetchDoc(url, { method = 'GET', body, accept = 'text/html,*/*', timeoutMs = FETCH_TIMEOUT_MS, maxBytes = 4_000_000, cacheTtlMs = CACHE_TTL_MS } = {}) {
  const deadline = Date.now() + timeoutMs;
  const target = await resolvePublicUrl(url, { deadline });
  const key = `${method} ${target.url.href} ${body ?? ''}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const request = (async () => {
    await pace(deadline);
    let current = target;
    let reqMethod = method;
    let reqBody = body;
    for (let hop = 0; ; hop += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ToolError('fetch_failure', `fetch timed out after ${timeoutMs} ms`);
      const res = await requestOnce(current, { method: reqMethod, body: reqBody, accept, timeoutMs: remaining, maxBytes });
      if (!res.redirect) {
        if (res.status >= 400) {
          const code = res.status === 404 ? 'not_found' : res.status === 429 ? 'rate_limited' : 'upstream_error';
          throw new ToolError(code, `upstream responded ${res.status}`, { status: res.status });
        }
        const doc = { finalUrl: current.url.href, status: res.status, contentType: res.contentType, text: res.text };
        if (cacheTtlMs > 0) cacheSet(key, doc, cacheTtlMs);
        return doc;
      }
      if (hop >= MAX_REDIRECTS) throw new ToolError('upstream_error', 'too many redirects');
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && reqMethod === 'POST')) {
        reqMethod = 'GET';
        reqBody = undefined;
      }
      current = await resolvePublicUrl(new URL(res.redirect, current.url).href, { deadline });
    }
  })();

  inFlight.set(key, request);
  try {
    return await request;
  } finally {
    if (inFlight.get(key) === request) inFlight.delete(key);
  }
}

export async function jsonDoc(url, opts = {}) {
  const doc = await fetchDoc(url, { accept: 'application/json', ...opts });
  try {
    return JSON.parse(doc.text);
  } catch {
    throw new ToolError('upstream_invalid', 'upstream returned a non-JSON body');
  }
}

// The site's own pages call these POST endpoints for their tables; the body is a
// plain JSON envelope of the arguments the page would have passed.
export async function postJson(url, payload, opts = {}) {
  return jsonDoc(url, { method: 'POST', body: JSON.stringify(payload), ...opts });
}

// ---------------------------------------------------------------- text utils
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"' };

export function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

export function htmlToText(html) {
  return decodeEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|section|article|li|tr|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- table reader
// Every secform4 table packs several values into one cell separated by <BR>, so
// a cell keeps both the flattened text and the per-line values.
function readCell(html) {
  const links = [...String(html).matchAll(/href="([^"]+)"/gi)].map((m) => decodeEntities(m[1]));
  const lines = String(html)
    .replace(/<img[^>]*>/gi, ' ')
    .split(/<br\s*\/?>/i)
    .map((part) => htmlToText(part))
    .filter(Boolean);
  return { text: squash(htmlToText(html.replace(/<br\s*\/?>/gi, ' '))), lines, links };
}

export function parseTables(html) {
  // A bare `<td/>` (empty symbol cells) would otherwise swallow the next cell.
  const clean = String(html).replace(/<(t[dh])\s*\/>/gi, '<$1></$1>');
  return [...clean.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => {
    const rows = [...m[0].matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) =>
      [...r[0].matchAll(/<t[dh][\s\S]*?<\/t[dh]>/gi)].map((c) => readCell(c[0]))
    ).filter((cells) => cells.length);
    return { header: rows[0] ?? [], rows: rows.slice(1) };
  });
}

export function firstTableWithHeader(html, mustInclude) {
  const wanted = Array.isArray(mustInclude) ? mustInclude : [mustInclude];
  return parseTables(html).find((t) => {
    const head = t.header.map((c) => c.text.toLowerCase()).join(' ');
    return wanted.every((w) => head.includes(w.toLowerCase()));
  }) ?? null;
}

// ---------------------------------------------------------------- value parsing
export function num(s) {
  const m = squash(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

export function money(s) {
  const t = squash(s);
  if (!t || /^n\/?a$/i.test(t) || t === '-') return null;
  const scale = /\bB\b|\bBillion/i.test(t) ? 1e9 : /\bM\b|\bMillion/i.test(t) ? 1e6 : 1;
  const n = num(t);
  return n === null ? null : n * scale;
}

export function pct(s) {
  const t = squash(s);
  return /%/.test(t) ? num(t) : null;
}

// "2026-06-17" + "3:54 pm" -> "2026-06-17T15:54:00" (no zone: the site prints US
// Eastern without saying so, so we keep the wall-clock time rather than guess).
export function isoLocal(date, time) {
  const d = squash(date).match(/^(\d{4}-\d{2}-\d{2})$/);
  if (!d) return null;
  const tm = squash(time).match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  if (!tm) return `${d[1]}T00:00:00`;
  let h = Number(tm[1]) % 12;
  if (tm[3].toLowerCase() === 'pm') h += 12;
  return `${d[1]}T${String(h).padStart(2, '0')}:${tm[2]}:00`;
}

// ---------------------------------------------------------------- Form 4 flow table
// The /all-buys, /insider-sales and /significant-buys pages all use the same
// 10-column table as the company page. The header and every row's cell count are
// checked so a layout change raises upstream_changed instead of shifting values.
const FLOW_HEADER = [
  'Transaction Date', 'Reported DateTime', 'Company', 'Symbol', 'Insider Relationship',
  'Shares Traded', 'Average Price', 'Total Amount', 'Shares Owned', 'Filing',
];
const CIK_IN_HREF = /\/insider-trading\/(\d+)\.htm/i;
const cikOf = (cell) => cell.links.map((h) => h.match(CIK_IN_HREF)?.[1]).find(Boolean) ?? null;

function directionOf(label) {
  const word = squash(label).split(/\s+/)[0]?.toLowerCase();
  if (word === 'purchase' || word === 'buy') return 'Buy';
  if (word === 'sale') return 'Sale';
  return null;
}

export function parseTransactionFlowTable(html, page) {
  const table = firstTableWithHeader(html, FLOW_HEADER);
  if (!table) throw new ToolError('upstream_changed', `transaction table missing from the ${page} page`);
  const header = table.header.map((c) => squash(c.text).toLowerCase());
  if (table.header.length !== FLOW_HEADER.length || header.some((h, i) => h !== FLOW_HEADER[i].toLowerCase())) {
    throw new ToolError('upstream_changed', `transaction table header changed on the ${page} page`);
  }

  const transactions = [];
  for (const [index, cells] of table.rows.entries()) {
    if (cells.length !== FLOW_HEADER.length) {
      throw new ToolError('upstream_changed', `transaction row ${index + 1} has ${cells.length} cells on the ${page} page`);
    }
    const [date, reported, company, symbol, insider, shares, price, amount, owned, filing] = cells;
    const reported_at = isoLocal(reported.lines[0] ?? '', reported.lines[1] ?? '');
    const direction = directionOf(date.lines[1] ?? '');
    const filing_url = abs(filing.links[0]);
    if (!reported_at || !direction || !filing_url) {
      throw new ToolError('upstream_changed', `transaction row ${index + 1} is unreadable on the ${page} page`);
    }
    transactions.push({
      reported_at,
      direction,
      company: squash(company.lines[0] ?? '') || null,
      symbol: squash(symbol.lines[0] ?? symbol.text) || null,
      company_cik: cikOf(company),
      insider: squash(insider.lines[0] ?? '') || null,
      insider_cik: cikOf(insider),
      role: insider.lines.slice(1).join(', ') || null,
      total_amount: num(amount.text),
      shares: num(shares.text),
      share_price: num(price.text),
      shares_owned: num(owned.lines[0] ?? owned.text),
      filing_url,
    });
  }
  return transactions;
}

// ---------------------------------------------------------------- CIK helpers
export function normaliseCik(raw) {
  const s = squash(raw).replace(/^CIK/i, '').replace(/^0+/, '');
  if (!/^\d{1,10}$/.test(s)) throw bad('cik must be the digits-only SEC central index key, e.g. 320193');
  return s;
}

export const abs = (href) => (href ? new URL(decodeEntities(href), 'https://www.secform4.com').href : null);

export { UA };

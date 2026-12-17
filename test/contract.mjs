// Offline HTTP contract checks: spawns server.mjs on an ephemeral port and
// asserts the health probe, OpenAPI document, error envelope and status map.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { ENDPOINTS } from '../handler.mjs';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const CONTENT_TYPE = 'application/json; charset=utf-8';

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
}

function startServer() {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const port = new Promise((resolve, reject) => {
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
  return { child, port };
}

const { child, port: portPromise } = startServer();
try {
  const port = await portPromise;
  const base = `http://127.0.0.1:${port}`;

  async function call(method, path, body) {
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = body;
    }
    const res = await fetch(base + path, init);
    const text = await res.text();
    return { status: res.status, contentType: res.headers.get('content-type'), text, json: JSON.parse(text) };
  }

  function assertFail(result, status, code, messagePart) {
    assert.equal(result.status, status, `${status} ${code}: got ${result.status} ${result.text}`);
    assert.equal(result.contentType, CONTENT_TYPE);
    assert.deepEqual(Object.keys(result.json).sort(), ['error', 'ok']);
    assert.equal(result.json.ok, false);
    assert.deepEqual(Object.keys(result.json.error).sort(), ['code', 'message']);
    assert.equal(result.json.error.code, code);
    assert.ok(typeof result.json.error.message === 'string' && result.json.error.message.length > 0);
    if (messagePart) {
      assert.ok(result.json.error.message.includes(messagePart), `"${result.json.error.message}" lacks "${messagePart}"`);
    }
  }

  const health = await call('GET', '/health');
  assert.equal(health.status, 200);
  assert.equal(health.contentType, CONTENT_TYPE);
  assert.deepEqual(health.json, { ok: true, provider: 'secform4', endpoints: 11 });

  const openapi = await call('GET', '/openapi.json');
  assert.equal(openapi.status, 200);
  assert.equal(openapi.contentType, CONTENT_TYPE);
  assert.equal(openapi.json.openapi, '3.1.0');
  const runPost = openapi.json.paths?.['/v1/run']?.post;
  assert.ok(runPost, 'paths["/v1/run"].post must exist');
  assert.ok(
    openapi.json.servers[0].url.includes(`:${port}`),
    `servers[0].url is ${openapi.json.servers[0].url}, expected port ${port}`
  );
  const rows = openapi.json['x-endpoints'];
  assert.equal(rows.length, 11);
  assert.equal(rows.length, ENDPOINTS.length);
  assert.deepEqual(runPost.requestBody.content['application/json'].schema.properties.endpoint.enum, ENDPOINTS.map((e) => e.id));
  assert.deepEqual(rows, ENDPOINTS.map((e) => ({
    id: e.id,
    handler: e.handler,
    price_micros: e.price_micros,
    input_schema: e.input,
  })));
  for (const row of rows) assert.equal(row.price_micros, 0);

  assertFail(await call('POST', '/health'), 405, 'method_not_allowed');
  assertFail(await call('GET', '/v1/run'), 405, 'method_not_allowed');
  assertFail(await call('GET', '/no-such-route'), 404, 'not_found');

  assertFail(await call('POST', '/v1/run', JSON.stringify({ endpoint: 'secform4--~nope', input: {} })), 404, 'unknown_endpoint');
  assertFail(await call('POST', '/v1/run', '{'), 400, 'invalid_input');
  assertFail(await call('POST', '/v1/run', '{}'), 400, 'invalid_input');
  assertFail(
    await call('POST', '/v1/run', JSON.stringify({ endpoint: 'secform4--~get_insider_buys', input: [] })),
    400, 'invalid_input', 'input must be an object'
  );
  assertFail(
    await call('POST', '/v1/run', JSON.stringify({ endpoint: 'secform4--~get_insider_buys', input: {}, pad: 'x'.repeat(1_000_000) })),
    400, 'invalid_input', '1000000'
  );

  // Both handlers reject their input before any upstream request is made.
  assertFail(
    await call('POST', '/v1/run', JSON.stringify({ endpoint: 'secform4--~get_company_insider_trading', input: { cik: 'abc' } })),
    422, 'invalid_input'
  );
  assertFail(
    await call('POST', '/v1/run', JSON.stringify({ endpoint: 'secform4--~get_institution_holders', input: { cik: '320193', shares_outstanding: 0 } })),
    422, 'invalid_input'
  );

  console.log('contract ok');
} finally {
  await stop(child);
}

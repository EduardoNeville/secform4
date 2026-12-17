// HTTP surface for the free secform4 stand-in: a health probe, the OpenAPI
// document and one run route. Node 22 built-ins only.
import { createServer } from 'node:http';
import { ENDPOINTS, HANDLERS, PROVIDER, ToolError } from './handler.mjs';

const rawPort = process.env.PORT ?? '';
const PORT = rawPort.trim() === '' ? 8080 : Number(rawPort);
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new Error(`PORT must be an integer in 0..65535, got ${JSON.stringify(rawPort)}`);
}
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY = 1_000_000;

const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'SECForm4 (free stand-in)',
    version: '0.1.0',
    description: PROVIDER.description,
  },
  servers: [{ url: `http://localhost:${PORT}` }],
  paths: {
    '/v1/run': {
      post: {
        operationId: 'run',
        summary: 'Run one secform4 endpoint',
        description: 'Runs the named endpoint in-process against the public origin and returns its typed JSON.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['endpoint'],
                properties: {
                  endpoint: { type: 'string', enum: ENDPOINTS.map((e) => e.id) },
                  input: { type: 'object', description: 'The endpoint\'s own input schema, see x-endpoints' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: '{ ok: true, endpoint, data }' },
          400: { description: '{ ok: false, error: { code: invalid_input } } — body is not JSON, exceeds 1 MB, has no endpoint, or input is not an object' },
          404: { description: '{ ok: false, error: { code: unknown_endpoint } }' },
          405: { description: 'method not allowed on this path' },
          422: { description: '{ ok: false, error: { code, message } } — the handler rejected the input or the upstream failed (invalid_input, not_found, rate_limited, upstream_error, upstream_invalid, upstream_changed, upstream_unavailable, fetch_failure, dns_failure, blocked_target)' },
          500: { description: '{ ok: false, error: { code: internal } }' },
        },
      },
    },
  },
};
openapi['x-endpoints'] = ENDPOINTS.map((e) => ({
  id: e.id,
  handler: e.handler,
  price_micros: e.price_micros,
  input_schema: e.input,
}));

const send = (res, status, body) => {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
};

const fail = (res, status, code, message) => send(res, status, { ok: false, error: { code, message } });

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const ROUTES = { '/health': ['GET'], '/openapi.json': ['GET'], '/v1/run': ['POST'] };

async function run(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (err) {
    return fail(res, 400, 'invalid_input', err.message === 'body too large' ? `body must be under ${MAX_BODY} bytes` : 'body must be JSON: { endpoint, input }');
  }
  if (!body || typeof body !== 'object' || typeof body.endpoint !== 'string' || !body.endpoint) {
    return fail(res, 400, 'invalid_input', 'body must be JSON: { endpoint, input }');
  }
  if (body.input != null && (typeof body.input !== 'object' || Array.isArray(body.input))) {
    return fail(res, 400, 'invalid_input', 'input must be an object');
  }
  const handler = HANDLERS[body.endpoint];
  if (!handler) return fail(res, 404, 'unknown_endpoint', `unknown endpoint: ${body.endpoint}`);

  try {
    return send(res, 200, { ok: true, endpoint: body.endpoint, data: await handler(body.input ?? {}) });
  } catch (err) {
    // A handler refusal (bad input, upstream change) is a normal answer, not a crash.
    if (err instanceof ToolError) return fail(res, 422, err.code || 'handler_failed', err.message || 'handler failed');
    return fail(res, 500, 'internal', 'handler failed unexpectedly');
  }
}

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    const allowed = ROUTES[path];
    if (!allowed) return fail(res, 404, 'not_found', `no route for ${req.method} ${path}`);
    if (!allowed.includes(req.method)) return fail(res, 405, 'method_not_allowed', `allowed: ${allowed.join(', ')}`);

    if (path === '/health') return send(res, 200, { ok: true, provider: PROVIDER.id, endpoints: ENDPOINTS.length });
    if (path === '/openapi.json') return send(res, 200, openapi);
    return await run(req, res);
  } catch {
    if (!res.headersSent) return fail(res, 500, 'internal', 'request failed unexpectedly');
    res.destroy();
  }
});

server.listen(PORT, HOST, () => {
  const port = server.address().port;
  openapi.servers[0].url = `http://localhost:${port}`;
  console.log(`secform4 free stand-in on http://${HOST}:${port} (${ENDPOINTS.length} endpoints)`);
});

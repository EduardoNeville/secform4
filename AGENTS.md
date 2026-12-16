# AGENTS — editing this hosted server

This repo is one of the 14 free stand-in servers behind the Openoid gateway
(`https://gateway.openoid.eduardoneville.com`). Hosting contract + endpoint
metadata: `BRIEF.md`. Upstream reverse-engineering notes: `UPSTREAM.md`.
Human quickstart: `README.md`.

## Commands

```sh
node --check handler.mjs
node --check server.mjs
node test/unit.mjs        # offline checks, prints "unit ok"
node test/contract.mjs    # offline HTTP surface checks, prints "contract ok"
node test/smoke.mjs       # live network, exits 0, prints "13 ok" (~12 s)
```

Contract check: `node test/contract.mjs` spawns the server on `PORT=0` and hits
`GET /health`, `GET /openapi.json`, and the `/v1/run` envelopes and errors; the
manual curl equivalent still works after `PORT=8080 node server.mjs`.

## What never to change

- provider id `secform4`, repo/row ids `secform4--~<operation>`, and the
  endpoint id → handler mapping in `handler.mjs`; the gateway registry is
  generated from them.
- input field names in each endpoint's exported `input` schema (catalog contract);
  `cik` and `query` are required by their handlers.
- the HTTP envelope: `{ok:true,endpoint,data}` / `{ok:false,error:{code,message}}`,
  routes `/health`, `/openapi.json`, `/v1/run`, and the status map (422 for
  handler `ToolError`).
- the no-key / no-payment rule, robots.txt compliance, the descriptive
  `OpenoidBot/0.1` User-Agent, the 1 s origin pacing and bounded caches.

## Rules

- Node 22+ built-ins only. Zero npm dependencies; do not add `node_modules`.
- One handler per file under `endpoints/`; input schema is imported from the
  endpoint module so schema and validation cannot drift.
- `api_key`/credential fields are not accepted; every call works anonymously.
- Never invent upstream fields: omit or return `null` when the page does not say.

## Where facts live

- `BRIEF.md` — hosting contract, runtime, upstream, verification, agent metadata.
- `UPSTREAM.md` — historical reverse-engineering brief and input specs.
- `README.md` — run instructions and measured gaps vs the paid listing.

## Done means

`node --check handler.mjs` and `node --check server.mjs` pass, `node test/unit.mjs`,
`node test/contract.mjs` and `node test/smoke.mjs` exit 0, and the commit is clean
on `master`.

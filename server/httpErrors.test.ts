import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { apiErrorHandler, asyncRoute } from './httpErrors';

/** The same order as server.ts: body parser, routes, /api 404, then the error handler. */
async function startApp() {
  const app = express();
  app.use(express.json({ limit: '1kb' }));
  app.post('/api/boom', asyncRoute(async () => {
    throw new Error('secret internals: mongodb://user:pass@host');
  }));
  app.post('/api/ok', asyncRoute(async (req, res) => {
    res.json({ ok: true, got: req.body?.n ?? null });
  }));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });
  app.use('/api', apiErrorHandler);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: string) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  return { server, post };
}

test('apiErrorHandler is an Express error handler (4 arguments)', () => {
  assert.equal(apiErrorHandler.length, 4);
});

test('asyncRoute: a handler that throws gets a JSON 500 without internals, and the server keeps serving', async (t) => {
  const { server, post } = await startApp();
  t.after(() => server.close());
  const logged = t.mock.method(console, 'error', () => {}); // the handler logs the error server-side

  const r = await post('/api/boom', '{}');
  assert.equal(r.status, 500);
  assert.match(r.headers.get('content-type') ?? '', /application\/json/);
  const text = await r.text();
  assert.deepEqual(JSON.parse(text), { error: 'Something went wrong on the server. Please try again.' });
  assert.doesNotMatch(text, /secret|mongodb|Error:|at /);
  assert.equal(logged.mock.callCount(), 1);

  const next = await post('/api/ok', '{"n":1}');
  assert.equal(next.status, 200);
  assert.deepEqual(await next.json(), { ok: true, got: 1 });
});

test('apiErrorHandler: client errors keep their status (400 bad JSON, 413 too large), as JSON', async (t) => {
  const { server, post } = await startApp();
  t.after(() => server.close());

  const bad = await post('/api/ok', '{oops');
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: 'Invalid request.' });

  const big = await post('/api/ok', JSON.stringify({ n: 'x'.repeat(5000) }));
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { error: 'That request is too large.' });
});

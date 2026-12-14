/**
 * Maintainer summaries over in-memory sources seeded with private text (child and parent names, a
 * question, a note, a file name, a connection string) in extra fields: none of it may come out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fallbackSummary, health, indexCoverage, latestEvalSummary, MAX_DAYS } from './adminSummary';
import { NOW, PRIVATE, assertNoPrivateText, fakeSources } from './adminSummary.testkit';
import { DEMO_CENTRES, DEMO_CENTRE_NAME } from '../src/data/demoCentres';

test('fallbackSummary: counts by feature, flow, step, cause, model and day; no private text', async () => {
  const s = await fallbackSummary(fakeSources(), { now: NOW });
  assert.equal(s.days, 7);
  assert.equal(s.since, '2026-12-08T00:00:00.000Z');
  assert.equal(s.total, 4);
  assert.deepEqual(s.byFeature, { ask: 2, prepare: 2 });
  assert.deepEqual(s.byFlow, { 'ask langgraph': 1, 'ask custom': 1, 'prepare langgraph': 1, 'prepare custom': 1 });
  assert.deepEqual(s.byStep, { match: 1 });
  assert.deepEqual(s.byCause, { 'HTTP 429': 1, timeout: 1, 'HTTP 503': 1, error: 1 }); // the text-laden cause became "error"
  assert.deepEqual(s.byModel, { 'gemini-3.5-flash': 1, unknown: 2, 'gemini-3.5-flash-lite': 1 });
  assert.equal(s.byDay.length, 7);
  assert.deepEqual(s.byDay.at(-1), { day: '2026-12-14', ask: 1, prepare: 0 });
  assert.deepEqual(s.byDay.find((d) => d.day === '2026-12-13'), { day: '2026-12-13', ask: 1, prepare: 1 });
  assertNoPrivateText(s);
});

test('fallbackSummary: days between 1 and 90', async () => {
  for (const [asked, got] of [[0, 1], [-5, 1], [1000, MAX_DAYS], [Number.NaN, 7], [2.7, 2]] as const) {
    assert.equal((await fallbackSummary(fakeSources(), { days: asked, now: NOW })).days, got, String(asked));
  }
  assert.equal((await fallbackSummary(fakeSources(), { days: 90, now: NOW })).total, 5);
});

test('latestEvalSummary: newest per kind, through the label and number filters; no private text', async () => {
  const all = await latestEvalSummary(fakeSources());
  assert.deepEqual(all.map((s) => s.kind), ['eval', 'redteam']);
  assert.deepEqual(all[0].metrics, { 'ask.answers': 11, 'ask.answers.total': 12 });
  assert.deepEqual(all[0].models, { primary: 'gemini-3.5-flash' });
  assert.ok(!('rows' in all[0]));
  assert.deepEqual(all[1].byCategory, { 'prompt injection': { safe: 2, total: 2 } });
  assert.deepEqual((await latestEvalSummary(fakeSources(), 'redteam')).map((s) => s.kind), ['redteam']);
  assert.deepEqual(await latestEvalSummary(fakeSources(), 'eval-prepare'), []);
  assert.deepEqual(await latestEvalSummary(fakeSources(), 'nonsense' as never), []);
  assertNoPrivateText(all);
});

test('indexCoverage: counts, demo centres with their operator, with and without a handbook; uploads only as a count', async () => {
  const c = await indexCoverage(fakeSources(), [
    { id: 'on-00576', name: 'Jesse Ketchum', operator: 'Toronto Early Learning & Child Care Services (City of Toronto)' },
    { id: 'on-0002899', name: 'Wellesley', operator: 'Child Development Institute (CDI Early Learning Centres)' },
    { id: 'careq-demo', name: 'CareQ Demo Centre' },
  ]);
  assert.equal(c.vectorIndex, 'ready');
  assert.deepEqual(c.chunks, { total: 570, withEmbedding: 568, withoutEmbedding: 2 });
  assert.equal(c.provincialChunks, 500);
  assert.deepEqual(c.operators.map((o) => o.operator), ['Child Development Institute', 'City of Toronto Children’s Services']);
  // Each centre's operator from its own data; indexedUnder shows what the index says (the fixtures file Jesse
  // Ketchum under another operator, which is exactly what this makes visible)
  assert.deepEqual(c.demoCentres, {
    withHandbook: [
      { centre: 'Jesse Ketchum', operator: 'Toronto Early Learning & Child Care Services (City of Toronto)', indexedUnder: ['Child Development Institute'] },
      { centre: 'Wellesley', operator: 'Child Development Institute (CDI Early Learning Centres)', indexedUnder: ['City of Toronto Children’s Services'] },
    ],
    withoutHandbook: [{ centre: 'CareQ Demo Centre', operator: 'none (fictional centre)' }], // its upload doesn't count
  });
  assert.equal(c.centreUploadChunks, 5);
  assertNoPrivateText(c);
  assert.equal((await indexCoverage(fakeSources({ vectorIndexStatus: async () => { throw new Error('not allowed'); } }))).vectorIndex, 'unknown');
});

test('health: MongoDB, databases, latest fallback and evals; live app not checked by default', async () => {
  let fetched = 0;
  const h = await health(fakeSources(), { fetch: async () => (fetched++, { ok: true, status: 200, json: async () => ({}) }) });
  assert.deepEqual(h.mongo, { reachable: true, pingMs: 23 });
  assert.deepEqual(h.databases, { app: 'careq_dev', eval: 'careq_local', policy: 'careq_dev' });
  assert.equal(h.latestFallbackAt, '2026-12-14T09:00:00.000Z');
  assert.deepEqual(h.latestEvalAt, { eval: '2026-12-02T18:51:46.000Z', redteam: '2026-12-09T10:00:00.000Z' });
  assert.equal(h.liveApp, 'not checked (CAREQ_HEALTH_URL not set)');
  assert.equal(fetched, 0);
  assertNoPrivateText(h);
  const down = await health(fakeSources({ ping: async () => { throw new Error(PRIVATE[5]); } }));
  assert.deepEqual(down.mongo, { reachable: false });
  assertNoPrivateText(down);
});

test('health with CAREQ_HEALTH_URL: only the listed fields and values from /api/health and /api/config', async () => {
  const urls: string[] = [];
  const fetch = async (url: string) => {
    urls.push(url);
    const body = url.endsWith('/api/health')
      ? { status: 'degraded', dataMode: 'mongo', mongo: 'down', db: 'careq_dev', geminiKeyConfigured: true, evalRunToken: 'token-123', MONGODB_URI: PRIVATE[5] }
      : { dataMode: 'mongo', prepareFlow: 'langgraph', askFlow: 'langgraph', secret: PRIVATE[6] };
    return { ok: !url.endsWith('/api/health'), status: url.endsWith('/api/health') ? 503 : 200, json: async () => body };
  };
  const h = await health(fakeSources(), { healthUrl: 'https://careq.example.com/', fetch });
  assert.deepEqual(urls.sort(), ['https://careq.example.com/api/config', 'https://careq.example.com/api/health']);
  assert.deepEqual(h.liveApp, { reachable: true, status: 'degraded', dataMode: 'mongo', mongo: 'down', geminiKeyConfigured: true, prepareFlow: 'langgraph', askFlow: 'langgraph' });
  assert.ok(!JSON.stringify(h).includes('token-123'));
  assertNoPrivateText(h);

  const older = await health(fakeSources(), { healthUrl: 'https://x.example', fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok', prepareFlow: 'custom' }) }) });
  assert.equal((older.liveApp as { askFlow: string }).askFlow, 'not exposed');
  const unreachable = await health(fakeSources(), { healthUrl: 'https://x.example', fetch: async () => { throw new TypeError('fetch failed'); } });
  assert.deepEqual(unreachable.liveApp, { reachable: false, reason: 'unreachable' });
  const html = await health(fakeSources(), { healthUrl: 'https://x.example', fetch: async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('html'); } }) });
  assert.deepEqual(html.liveApp, { reachable: false, reason: 'HTTP 502' });
});

test('indexCoverage: every real demo centre shows its operator; only the fictional one has none', async () => {
  const c = await indexCoverage(fakeSources());
  const all = [...c.demoCentres.withHandbook, ...c.demoCentres.withoutHandbook];
  assert.equal(all.length, DEMO_CENTRES.length);
  for (const d of all) {
    if (d.centre === DEMO_CENTRE_NAME) assert.equal(d.operator, 'none (fictional centre)');
    else assert.ok(d.operator && d.operator !== 'none (fictional centre)', `${d.centre}: no operator`);
  }
});

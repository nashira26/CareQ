/**
 * Fallback events: exactly six fields with no private text, and recording that never slows down or
 * breaks the request (a write that hangs, throws or rejects; too many writes waiting).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '@google/genai';
import { askCauseAndModel, createFallbackRecorder, recordFallback, setFallbackSink, toFallbackEvent, type FallbackInput } from './fallbackEvents';
import { GeminiTimeoutError, createGenerate, failedModelOf, geminiCause, modelsFor, type CallModel } from './geminiModels';

const PRIVATE = ['Anya', 'Priya', 'When can Anya start?', 'birth_certificate.pdf', 'Hello, I am applying'];
const tick = () => new Promise((r) => setTimeout(r, 0));

test('an event has exactly feature, flow, step, cause, model and at; extra fields are dropped', () => {
  const input = {
    feature: 'prepare', flow: 'langgraph', step: 'draft', cause: 'HTTP 503', model: 'gemini-3.5-flash',
    question: PRIVATE[2], note: PRIVATE[4], childName: PRIVATE[0], fileName: PRIVATE[3],
  } as unknown as FallbackInput;
  const at = new Date('2026-12-14T12:00:00Z');
  const e = toFallbackEvent(input, at);
  assert.deepEqual(Object.keys(e).sort(), ['at', 'cause', 'feature', 'flow', 'model', 'step']);
  assert.deepEqual(e, { feature: 'prepare', flow: 'langgraph', step: 'draft', cause: 'HTTP 503', model: 'gemini-3.5-flash', at });
  const json = JSON.stringify(e);
  for (const p of PRIVATE) assert.ok(!json.includes(p), p);
});

test('free text in cause or model never gets through; Ask has no step', () => {
  const e = toFallbackEvent({ feature: 'ask', flow: 'custom', step: 'draft', cause: `error: ${PRIVATE[2]}`, model: `${PRIVATE[1]} model` });
  assert.equal(e.step, null); // Ask: always null
  assert.equal(e.cause, 'error');
  assert.equal(e.model, null);
  const odd = toFallbackEvent({ feature: 'x', flow: 'y', step: 'z', cause: 'timeout', model: 'gemini-3.5-flash-lite' } as unknown as FallbackInput);
  assert.deepEqual([odd.feature, odd.flow, odd.step, odd.cause, odd.model], ['ask', 'custom', null, 'timeout', 'gemini-3.5-flash-lite']);
});

test("Ask's failure kinds as cause and model", () => {
  assert.deepEqual(askCauseAndModel('HTTP 429 (gemini-3.5-flash)'), { cause: 'HTTP 429', model: 'gemini-3.5-flash' });
  assert.deepEqual(askCauseAndModel('HTTP 400'), { cause: 'HTTP 400', model: null });
  for (const k of ['timeout', 'tool limit', 'unreadable answer', 'error']) assert.deepEqual(askCauseAndModel(k), { cause: k, model: null });
  assert.deepEqual(askCauseAndModel('TypeError'), { cause: 'error', model: null });
});

test('a write that never finishes: recording returns at once', async () => {
  const rec = createFallbackRecorder(() => ({ insertOne: () => new Promise<never>(() => {}) }) as never);
  const started = performance.now();
  for (let i = 0; i < 10; i++) rec.record({ feature: 'ask', flow: 'custom', step: null, cause: 'timeout', model: null });
  assert.ok(performance.now() - started < 20, 'recording waited for the database');
});

test('a sink or write that throws or rejects: no exception, no unhandled rejection, one line with the failure type only', async () => {
  const lines: string[] = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    const throwsSink = createFallbackRecorder(() => { throw new TypeError(PRIVATE[2]); }, { warn: (l) => lines.push(l) });
    const throwsWrite = createFallbackRecorder(() => ({ insertOne: () => { throw new RangeError(PRIVATE[0]); } }) as never, { warn: (l) => lines.push(l) });
    const rejects = createFallbackRecorder(() => ({ insertOne: async () => { throw new Error(PRIVATE[4]); } }) as never, { warn: (l) => lines.push(l) });
    for (const r of [throwsSink, throwsWrite, rejects]) {
      assert.doesNotThrow(() => r.record({ feature: 'prepare', flow: 'custom', step: null, cause: 'error', model: null }));
    }
    await tick();
    await tick();
    assert.equal(unhandled.length, 0);
    assert.deepEqual(lines.sort(), ['[fallback-events] not recorded: Error', '[fallback-events] not recorded: RangeError', '[fallback-events] not recorded: TypeError']);
    for (const p of PRIVATE) assert.ok(!lines.join('\n').includes(p), p);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('too many writes waiting: new events are dropped (one line a minute), and recording resumes after', async () => {
  const lines: string[] = [];
  const pending: (() => void)[] = [];
  const written: unknown[] = [];
  const rec = createFallbackRecorder(
    () => ({ insertOne: (doc: unknown) => new Promise((resolve) => pending.push(() => (written.push(doc), resolve(undefined)))) }) as never,
    { maxInFlight: 3, warn: (l) => lines.push(l) }
  );
  const e: FallbackInput = { feature: 'ask', flow: 'langgraph', step: null, cause: 'HTTP 503', model: 'gemini-3.5-flash' };
  for (let i = 0; i < 6; i++) rec.record(e);
  await tick();
  assert.equal(rec.inFlight(), 3);
  assert.deepEqual(lines, ['[fallback-events] not recorded: too many writes waiting']); // once, not three times
  pending.splice(0).forEach((done) => done());
  await tick();
  assert.equal(rec.inFlight(), 0);
  assert.equal(written.length, 3);
  rec.record(e);
  await tick();
  assert.equal(rec.inFlight(), 1);
});

test('no sink (local mode, or not connected): nothing recorded, nothing thrown', () => {
  setFallbackSink(null);
  assert.doesNotThrow(() => recordFallback({ feature: 'ask', flow: 'custom', step: null, cause: 'timeout', model: null }));
  const rec = createFallbackRecorder(() => null);
  rec.record({ feature: 'ask', flow: 'custom', step: null, cause: 'timeout', model: null });
  assert.equal(rec.inFlight(), 0);
});

test('createGenerate: the failed model is kept per error (WeakMap), primary or backup', async () => {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    const { primary, backup } = modelsFor('prepare-application');
    const failWith = (byModel: Record<string, Error>): CallModel => async (_label, model) => {
      throw byModel[model] ?? new Error('unexpected model');
    };
    const generate503 = createGenerate(failWith({ [primary]: new ApiError({ message: 'busy', status: 503 }), [backup]: new ApiError({ message: 'busy', status: 503 }) }), true);
    const backupErr = await generate503('prepare-application', { contents: 'x' }).catch((e: unknown) => e);
    assert.equal(geminiCause(backupErr), 'HTTP 503');
    assert.equal(failedModelOf(backupErr), backup); // the backup failed last

    const generate400 = createGenerate(failWith({ [primary]: new ApiError({ message: 'bad', status: 400 }) }), true);
    const primaryErr = await generate400('prepare-application', { contents: 'x' }).catch((e: unknown) => e);
    assert.equal(failedModelOf(primaryErr), primary); // not retried: the primary

    assert.equal(geminiCause(new GeminiTimeoutError('slow')), 'timeout');
    assert.equal(failedModelOf(new GeminiTimeoutError('budget')), null); // not from createGenerate
    assert.equal(failedModelOf('a string'), null);
  } finally {
    console.warn = quiet;
  }
});

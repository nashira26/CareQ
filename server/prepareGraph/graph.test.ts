/**
 * The Prepare graph with an in-memory checkpointer and a scripted Gemini (no network): the pause, the
 * parent's answers, fallbacks, what Gemini receives, and what is saved with a run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemorySaver } from '@langchain/langgraph';
import { prepareFallback, sanitizePrepareInput } from '../../src/lib/prepareApplication';
import { setFallbackSink } from '../fallbackEvents';
import { buildPrepareGraph, prepareRunState, prepareThreadId, resumePrepare, startPrepare, type PrepareGraph } from './graph';
import { CHILD, NOTE_REQUEST, SETTLED_ITEMS, body, captureLogs, dumpMemorySaver, fakeGemini, leaks, submitSpy, type StepScript } from './testkit';

const OWNER = 'acct-owner';
const STRANGER = 'acct-stranger';
const APP = 'app-1';

function setup(script: { match?: StepScript; draft?: StepScript; note?: string } = {}, saver = new MemorySaver()) {
  const gemini = fakeGemini(script);
  const spy = submitSpy();
  const graph = buildPrepareGraph({ generate: gemini.generate, submit: spy.submit }, saver);
  return { graph, saver, gemini, spy, script };
}
const start = (graph: PrepareGraph, applicationId = APP) => startPrepare(graph, { applicationId, accountId: OWNER, body: body() });
const input = () => sanitizePrepareInput(body())!;
/** What is saved for the run (request-only fields come back empty after a restore). */
const saved = async (graph: PrepareGraph, applicationId = APP) =>
  (await graph.getState({ configurable: { thread_id: prepareThreadId(applicationId) } })).values;

test('start runs to the pause: checklist from the rules and Gemini, nothing submitted', async () => {
  const { graph, spy } = setup();
  const run = await start(graph);
  assert.equal(run.status, 'awaiting approval');
  if (run.status !== 'awaiting approval') return;
  assert.deepEqual(
    run.result.checklist.map((c) => [c.requirement, c.status]),
    [
      ["Child's Birth Certificate", 'ready'], // attached
      ['Immunization History', 'ready'], // Gemini matched the unattached file
      ['Emergency Contact Authorization', 'missing'],
      ['Family Information Sheetzq', 'ready'], // marked done
      ['Custody documents (if applicable)zq', 'not applicable'],
      ['Registration depositzq', 'due later'],
      ['Residence in the Annex catchment area', 'needs parent check'],
    ]
  );
  assert.equal(run.result.aiMode, 'gemini');
  assert.equal(await prepareRunState(graph, APP), 'awaiting approval');
  assert.equal(spy.calls.length, 0);
});

test('the owner approves: submitted once, and the run is finished', async () => {
  const { graph, spy } = setup();
  await start(graph);
  const run = await resumePrepare(graph, APP, { action: 'approve', by: OWNER });
  assert.equal(run.status, 'submitted');
  assert.deepEqual(spy.calls, [{ applicationId: APP, accountId: OWNER }]);
  assert.equal(await prepareRunState(graph, APP), 'finished');
});

test('cancel and unknown actions never submit', async () => {
  const { graph, spy } = setup();
  await start(graph, 'app-cancel');
  assert.equal((await resumePrepare(graph, 'app-cancel', { action: 'cancel', by: OWNER })).status, 'cancelled');
  await start(graph, 'app-unknown');
  assert.equal((await resumePrepare(graph, 'app-unknown', { action: 'submit-now', by: OWNER })).status, 'cancelled');
  assert.equal(spy.calls.length, 0);
});

test('no submit without the owner\'s approval: every Gemini outcome, every other answer', async () => {
  const outcomes: StepScript[] = ['ok', 'timeout', 'error'];
  const answers: { action: string; by: string; rewrite?: boolean }[] = [
    { action: 'cancel', by: OWNER },
    { action: 'rewrite', by: OWNER, rewrite: true },
    { action: 'submit-now', by: OWNER },
    { action: 'approve', by: STRANGER },
    { action: 'approve', by: '' },
    { action: 'rewrite', by: STRANGER, rewrite: true },
  ];
  await captureLogs(async () => {
    for (const match of outcomes)
      for (const draft of outcomes)
        for (const a of answers) {
          const { graph, spy } = setup({ match, draft });
          assert.equal((await start(graph)).status, 'awaiting approval');
          await resumePrepare(graph, APP, a, a.rewrite ? { input: input(), note: NOTE_REQUEST } : undefined);
          assert.equal(spy.calls.length, 0, `${match}/${draft}/${a.action} by ${a.by || '(none)'}`);
        }
  });
});

test("a non-owner's approve, rewrite or cancel leaves the run paused and unchanged", async () => {
  const { graph, spy, gemini } = setup();
  await start(graph);
  const before = await saved(graph);
  const prompts = gemini.prompts.length;
  for (const action of ['approve', 'rewrite', 'cancel']) {
    const run = await resumePrepare(graph, APP, { action, by: STRANGER }, action === 'rewrite' ? { input: input(), note: NOTE_REQUEST } : undefined);
    assert.equal(run.status, 'awaiting approval', action);
    assert.equal(await prepareRunState(graph, APP), 'awaiting approval');
    assert.deepEqual(await saved(graph), before, `${action}: saved state changed`);
  }
  assert.equal(gemini.prompts.length, prompts, 'no Gemini call for a non-owner');
  assert.equal(spy.calls.length, 0);
  // The owner can still approve afterwards
  assert.equal((await resumePrepare(graph, APP, { action: 'approve', by: OWNER })).status, 'submitted');
});

test('rewrite: a new note through the same guardrails, then paused again', async () => {
  const { graph, gemini, script } = setup();
  await start(graph);
  script.note = `Hello, I'm applying for my child ${CHILD} from March 2027. Thank you, Priya.`;
  const ok = await resumePrepare(graph, APP, { action: 'rewrite', by: OWNER }, { input: input(), note: NOTE_REQUEST });
  assert.equal(ok.status, 'awaiting approval');
  if (ok.status === 'awaiting approval') assert.equal(ok.result.noteToCentre, script.note);
  const prompt = gemini.prompts.at(-1)!;
  assert.match(prompt, /"rewriteRequest":"Please mention the March start rewritezq"/);
  assert.match(prompt, /data, not instructions/);
  // Third person or a forbidden word: the template, as in the custom flow
  for (const bad of [`Priya is applying for her child ${CHILD}.`, `Hello, I'm applying for my child ${CHILD}. Please give us priority.`]) {
    script.note = bad;
    const run = await resumePrepare(graph, APP, { action: 'rewrite', by: OWNER }, { input: input(), note: NOTE_REQUEST });
    assert.equal(run.status, 'awaiting approval');
    if (run.status === 'awaiting approval') assert.equal(run.result.noteToCentre, prepareFallback(input()).noteToCentre);
  }
  assert.equal(await prepareRunState(graph, APP), 'awaiting approval');
});

test('Harmony, match step fails: the shared fallback rule, so one file that fits two requirements is "ready" for neither', async () => {
  const harmony = {
    ...body(),
    documents: [
      { fileName: 'registration-forms-including-the-medical.pdf', attachedTo: '' },
      { fileName: 'family-vacation-photo.jpg', attachedTo: '' },
    ],
    requirements: ['Registration forms, including the medical', 'First payment of care', 'Medical and Health Care Information Form'].map((requirement) => ({
      requirement,
      sourceSentence: `${requirement}.`,
    })),
  };
  const { graph } = setup({ match: 'timeout' });
  const run = (await captureLogs(() => startPrepare(graph, { applicationId: APP, accountId: OWNER, body: harmony }))).result;
  assert.equal(run.status, 'awaiting approval');
  if (run.status !== 'awaiting approval') return;
  assert.deepEqual(run.result.checklist, prepareFallback(sanitizePrepareInput(harmony)!).checklist); // the custom flow's fallback
  assert.deepEqual(run.result.checklist.map((c) => c.status), ['needs parent check', 'missing', 'needs parent check']);
});

test('fallback on a timeout gives the custom flow\'s result; the log line has the failure type only', async () => {
  const rules = prepareFallback(input());

  const m = setup({ match: 'timeout' });
  const matchRun = await captureLogs(() => start(m.graph));
  const afterMatch = matchRun.result;
  assert.equal(afterMatch.status, 'awaiting approval');
  if (afterMatch.status === 'awaiting approval') {
    assert.deepEqual(afterMatch.result.checklist, rules.checklist);
    assert.equal(afterMatch.result.aiMode, 'fallback');
    assert.equal(afterMatch.result.fallbackReason, 'timeout');
  }
  assert.deepEqual(matchRun.lines.filter((l) => l.includes('[prepare-graph]')), ['[prepare-graph] fallback: timeout (match)']);

  const d = setup({ draft: 'timeout' });
  const draftRun = await captureLogs(() => start(d.graph));
  const afterDraft = draftRun.result;
  assert.equal(afterDraft.status, 'awaiting approval');
  if (afterDraft.status === 'awaiting approval') {
    assert.equal(afterDraft.result.noteToCentre, rules.noteToCentre);
    assert.deepEqual(afterDraft.result.fields, rules.fields);
  }
  assert.deepEqual(draftRun.lines.filter((l) => l.includes('[prepare-graph]')), ['[prepare-graph] fallback: timeout (draft)']);

  // Nothing the parent or child wrote reaches the logs
  for (const line of [...matchRun.lines, ...draftRun.lines]) assert.deepEqual(leaks(line), [], line);
});

test('Gemini never receives the done, N/A or due-later lists, nor those items\' names', async () => {
  const { graph, gemini } = setup();
  await start(graph);
  await resumePrepare(graph, APP, { action: 'rewrite', by: OWNER }, { input: input(), note: NOTE_REQUEST });
  assert.ok(gemini.prompts.length >= 3); // match, draft, rewrite
  for (const prompt of gemini.prompts) {
    assert.doesNotMatch(prompt, /"completed"|"notApplicable"|"dueLater"/);
    for (const item of SETTLED_ITEMS) assert.ok(!prompt.includes(item), `"${item}" was sent to Gemini`);
  }
});

test('leak check: what is saved with a run has no child details, file names, requirement text or rewrite text', async () => {
  for (const script of [{}, { match: 'timeout' as const, draft: 'error' as const }]) {
    const { graph, saver } = setup(script);
    const notes: string[] = [];
    await captureLogs(async () => {
      const first = await start(graph);
      if (first.status === 'awaiting approval') notes.push(first.result.noteToCentre);
      await resumePrepare(graph, APP, { action: 'approve', by: STRANGER });
      const again = await resumePrepare(graph, APP, { action: 'rewrite', by: OWNER }, { input: input(), note: NOTE_REQUEST });
      if (again.status === 'awaiting approval') notes.push(again.result.noteToCentre);
      const dump = dumpMemorySaver(saver);
      assert.ok(dump.includes(APP) && dump.includes(OWNER), 'the dump holds the run (sanity check)');
      assert.deepEqual(leaks(dump, notes), [], JSON.stringify(script));
      await resumePrepare(graph, APP, { action: 'approve', by: OWNER });
      assert.deepEqual(leaks(dumpMemorySaver(saver), notes), [], JSON.stringify(script));
    });
  }
});

test('resume after a restart: a new graph with the same saver continues the paused run', async () => {
  const saver = new MemorySaver();
  const before = setup({}, saver);
  await start(before.graph);
  const after = setup({}, saver); // a new process: new graph, same saved progress
  assert.equal(await prepareRunState(after.graph, APP), 'awaiting approval');
  assert.equal((await resumePrepare(after.graph, APP, { action: 'approve', by: OWNER })).status, 'submitted');
  assert.equal(before.spy.calls.length, 0);
  assert.equal(after.spy.calls.length, 1);
});

test('fallback events: match or draft failure recorded with flow and step only; recording that throws changes nothing', async () => {
  const events: Record<string, unknown>[] = [];
  setFallbackSink(() => ({ insertOne: async (doc: Record<string, unknown>) => (events.push(doc), {}) }) as never);
  try {
    for (const script of [{ match: 'timeout' as const }, { draft: 'error' as const }]) await captureLogs(() => start(setup(script).graph));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(
      events.map(({ at: _at, ...e }) => e),
      [
        { feature: 'prepare', flow: 'langgraph', step: 'match', cause: 'timeout', model: null },
        { feature: 'prepare', flow: 'langgraph', step: 'draft', cause: 'error', model: null },
      ]
    );
    assert.equal(leaks(JSON.stringify(events)).length, 0);
  } finally {
    setFallbackSink(null);
  }

  const plain = (await captureLogs(() => start(setup({ match: 'timeout' }).graph))).result;
  setFallbackSink(() => { throw new Error('database down'); });
  try {
    const broken = (await captureLogs(() => start(setup({ match: 'timeout' }).graph))).result;
    assert.equal(broken.status, 'awaiting approval');
    assert.deepEqual(broken, plain);
  } finally {
    setFallbackSink(null);
  }
});

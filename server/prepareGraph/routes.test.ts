/**
 * The start and resume handlers (PREPARE_FLOW=langgraph) over the seeded in-memory repo, an in-memory
 * checkpointer, a scripted Gemini and the real submitApplication: ownership, the body check, the
 * session's account as `by`, double approves (one server and two), cancel and rewrite.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { MemorySaver } from '@langchain/langgraph';
import { MemoryRepo } from '../../src/lib/repo';
import { actorOf, buildSeedWorld, type AccountRecord, type PasswordHasher } from '../../src/lib/world';
import { submitApplication, updateDraft } from '../../src/lib/service';
import { buildPrepareInput } from '../../src/lib/prepareApplication';
import { buildPrepareGraph, prepareRunState, prepareThreadId } from './graph';
import { prepareFlowName, prepareGraphHandlers } from './routes';
import { NOTE_REQUEST, captureLogs, fakeGemini } from './testkit';

const hasher: PasswordHasher = {
  hash: async (p) => createHash('sha256').update(p).digest('hex'),
  verify: async (p, h) => createHash('sha256').update(p).digest('hex') === h,
};

/** One "server": its own handlers (and in-process lock) over the given saver and repo. */
function server(repo: MemoryRepo, saver: MemorySaver, submitDelayMs = 0) {
  const gemini = fakeGemini();
  const submits: string[] = [];
  const submit = async (applicationId: string, accountId: string) => {
    submits.push(accountId);
    if (submitDelayMs) await new Promise((r) => setTimeout(r, submitDelayMs));
    await submitApplication(repo, actorOf((await repo.getAccount(accountId))!), applicationId);
  };
  const graph = buildPrepareGraph({ generate: gemini.generate, submit }, saver);
  return { graph, gemini, submits, handlers: prepareGraphHandlers({ graph, saver, repo: () => repo }) };
}

async function setup(submitDelayMs = 0) {
  const world = await buildSeedWorld(hasher);
  const repo = new MemoryRepo(world);
  const draft = world.applications.find((a) => a.status === 'Draft' && world.centres.find((c) => c.id === a.centreId)?.requirements.length)!;
  const sent = world.applications.find((a) => a.parentAccountId === draft.parentAccountId && a.status !== 'Draft')!;
  const owner = (await repo.getAccount(draft.parentAccountId))!;
  const stranger: AccountRecord = { ...owner, id: 'acct-stranger', email: 'stranger@example.ca', name: 'Sam Stranger' };
  const centreAccount = world.accounts.find((a) => a.role === 'centre')!;
  const centre = world.centres.find((c) => c.id === draft.centreId)!;
  const saver = new MemorySaver();
  const startBody = (applicationId = draft.id) => ({ ...buildPrepareInput(draft, centre, owner), applicationId });
  return { world, repo, draft, sent, owner, stranger, centreAccount, saver, startBody, one: server(repo, saver, submitDelayMs) };
}

/** Calls a handler like Express would; returns the status and JSON body. */
async function call(h: ReturnType<typeof prepareGraphHandlers>, fn: 'start' | 'resume', account: AccountRecord | undefined, body: unknown, applicationId = '') {
  let status = 200;
  let json: any;
  const res = {
    locals: { account },
    status(s: number) { status = s; return res; },
    json(b: unknown) { json = b; return res; },
  } as unknown as Response;
  await h[fn]({ body, params: { applicationId } } as unknown as Request, res);
  return { status, json };
}

test('start: the owner gets the prepared draft; another parent or a centre 404; a sent application 409; a bad body 400', async () => {
  const { draft, sent, owner, stranger, centreAccount, startBody, one } = await setup();
  const ok = await call(one.handlers, 'start', owner, startBody());
  assert.equal(ok.status, 200);
  assert.equal(ok.json.status, 'awaiting approval');
  assert.equal(ok.json.flow, 'langgraph');
  for (const key of ['fields', 'checklist', 'missingItems', 'noteToCentre', 'aiMode', 'modelUsed']) assert.ok(key in ok.json, key); // the custom flow's shape
  assert.equal((await call(one.handlers, 'start', stranger, startBody())).status, 404);
  assert.equal((await call(one.handlers, 'start', centreAccount, startBody())).status, 404);
  assert.equal((await call(one.handlers, 'start', undefined, startBody())).status, 404);
  assert.equal((await call(one.handlers, 'start', owner, startBody(sent.id))).status, 409);
  assert.equal((await call(one.handlers, 'start', owner, { applicationId: draft.id, childFirstName: '' })).status, 400);
});

test('resume body: unknown action, a rewrite note over 200 characters, or an empty one: 400', async () => {
  const { draft, owner, startBody, one } = await setup();
  await call(one.handlers, 'start', owner, startBody());
  for (const body of [{ action: 'submit-now' }, { action: 'rewrite', note: 'x'.repeat(201) }, { action: 'rewrite', note: '   ' }, { action: 'rewrite' }, {}]) {
    assert.equal((await call(one.handlers, 'resume', owner, body, draft.id)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal(await prepareRunState(one.graph, draft.id), 'awaiting approval');
});

test("another parent's approve, rewrite or cancel: 404, and the run stays paused and unchanged", async () => {
  const { draft, owner, stranger, startBody, one } = await setup();
  await call(one.handlers, 'start', owner, startBody());
  const savedBefore = (await one.graph.getState({ configurable: { thread_id: prepareThreadId(draft.id) } })).values;
  for (const body of [{ action: 'approve' }, { action: 'rewrite', note: NOTE_REQUEST }, { action: 'cancel' }]) {
    assert.equal((await call(one.handlers, 'resume', stranger, body, draft.id)).status, 404, body.action);
  }
  assert.equal(await prepareRunState(one.graph, draft.id), 'awaiting approval');
  assert.deepEqual((await one.graph.getState({ configurable: { thread_id: prepareThreadId(draft.id) } })).values, savedBefore);
  assert.equal(one.submits.length, 0);
});

test('`by` comes from the session: a `by` in the body is ignored', async () => {
  const { repo, draft, owner, stranger, startBody, one } = await setup();
  await call(one.handlers, 'start', owner, startBody());
  const r = await call(one.handlers, 'resume', owner, { action: 'approve', by: stranger.id }, draft.id);
  assert.equal(r.json.status, 'submitted');
  assert.deepEqual(one.submits, [owner.id]);
  assert.equal((await repo.getApplication(draft.id))!.status, 'Submitted');
});

test("approve sends what the parent sees: their edited note and checklist, not the graph's copy", async () => {
  const { repo, draft, owner, startBody, one } = await setup();
  const started = await call(one.handlers, 'start', owner, startBody());
  const { fields, checklist, missingItems, noteToCentre: graphNote, aiMode, modelUsed } = started.json;
  // The Apply tab saves the AI draft, then the parent edits it on screen (saved before approving)
  const editedNote = 'Edited by the parent before approving.';
  assert.notEqual(editedNote, graphNote);
  const editedChecklist = checklist.map((c: any, i: number) => (i === 0 ? { ...c, status: 'missing', setBy: 'parent' } : c));
  await updateDraft(repo, actorOf(owner), draft.id, {
    kind: 'preparedDraft',
    draft: { fields, checklist: editedChecklist, missingItems, noteToCentre: editedNote, noteEditedByParent: true, aiMode, modelUsed },
  });
  const r = await call(one.handlers, 'resume', owner, { action: 'approve' }, draft.id);
  assert.equal(r.json.status, 'submitted');
  const sent = (await repo.getApplication(draft.id))!;
  assert.equal(sent.status, 'Submitted');
  assert.equal(sent.noteToCentre, editedNote);
  assert.deepEqual(sent.preparedChecklist, editedChecklist);
});

test('two approves at once on one server: one submit, the other 409; a later approve 404', async () => {
  const { repo, draft, owner, startBody, one } = await setup(20);
  await call(one.handlers, 'start', owner, startBody());
  const results = await Promise.all([1, 2].map(() => call(one.handlers, 'resume', owner, { action: 'approve' }, draft.id)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(one.submits.length, 1);
  assert.equal((await repo.getApplication(draft.id))!.status, 'Submitted');
  assert.equal((await call(one.handlers, 'resume', owner, { action: 'approve' }, draft.id)).status, 404);
});

test('two approves at once on two servers (same saved progress and database): submitted once, the centre notified once', async () => {
  const { repo, draft, owner, saver, startBody, one } = await setup(20);
  const two = server(repo, saver, 20); // a second server: its own lock
  await call(one.handlers, 'start', owner, startBody());
  const { result: results } = await captureLogs(() =>
    Promise.all([call(one.handlers, 'resume', owner, { action: 'approve' }, draft.id), call(two.handlers, 'resume', owner, { action: 'approve' }, draft.id)])
  );
  assert.equal(results.filter((r) => r.status === 200 && r.json.status === 'submitted').length, 1);
  assert.ok(results.some((r) => r.status === 409 || r.status === 404), JSON.stringify(results.map((r) => r.status)));
  assert.equal((await repo.getApplication(draft.id))!.status, 'Submitted');
  const notified = (await repo.listNotifications(draft.centreId)).filter((n) => /submitted an application/.test(n.message));
  assert.equal(notified.length, 1);
});

test('cancel: nothing submitted, the run deleted; answering again 404', async () => {
  const { repo, draft, owner, startBody, one } = await setup();
  await call(one.handlers, 'start', owner, startBody());
  const r = await call(one.handlers, 'resume', owner, { action: 'cancel' }, draft.id);
  assert.equal(r.json.status, 'cancelled');
  assert.equal(await prepareRunState(one.graph, draft.id), 'none');
  assert.equal(one.submits.length, 0);
  assert.equal((await repo.getApplication(draft.id))!.status, 'Draft');
  assert.equal((await call(one.handlers, 'resume', owner, { action: 'approve' }, draft.id)).status, 404);
});

test('rewrite through the endpoint: the input is rebuilt from the database, the new note returned, still paused', async () => {
  const { draft, owner, startBody, one } = await setup();
  await call(one.handlers, 'start', owner, startBody());
  const r = await call(one.handlers, 'resume', owner, { action: 'rewrite', note: NOTE_REQUEST }, draft.id);
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'awaiting approval');
  assert.equal(typeof r.json.noteToCentre, 'string');
  assert.ok(!('checklist' in r.json), 'a rewrite returns the note, not a checklist');
  const prompt = one.gemini.prompts.at(-1)!;
  assert.ok(prompt.includes(draft.childName.split(/\s+/)[0]), 'the rebuilt input reached the draft step');
  assert.ok(prompt.includes(NOTE_REQUEST));
  assert.equal(await prepareRunState(one.graph, draft.id), 'awaiting approval');
});

test('approve after the application was sent another way: 409, and the run is deleted', async () => {
  const { repo, draft, owner, startBody, one } = await setup();
  await call(one.handlers, 'start', owner, startBody());
  await submitApplication(repo, actorOf(owner), draft.id); // e.g. from another tab, without the graph
  const { result: r } = await captureLogs(() => call(one.handlers, 'resume', owner, { action: 'approve' }, draft.id));
  assert.equal(r.status, 409);
  assert.equal(await prepareRunState(one.graph, draft.id), 'none');
});

test('sent with the normal submit: forgetRun deletes the paused run; another application\'s run is kept', async () => {
  const { repo, world, draft, owner, startBody, one } = await setup();
  await call(one.handlers, 'start', owner, startBody());
  const other = world.applications.find((a) => a.id !== draft.id)!;
  await submitApplication(repo, actorOf(owner), draft.id); // the footer's "Approve and send" after a refresh
  await one.handlers.forgetRun(other.id); // a different application: this run stays
  assert.equal(await prepareRunState(one.graph, draft.id), 'awaiting approval');
  await one.handlers.forgetRun(draft.id);
  assert.equal(await prepareRunState(one.graph, draft.id), 'none');
  await one.handlers.forgetRun(draft.id); // no run: nothing to do, no error
});

test('PREPARE_FLOW: custom by default; langgraph only when asked; anything else is custom', async () => {
  await captureLogs(async () => {
    assert.equal(prepareFlowName(undefined), 'custom');
    assert.equal(prepareFlowName(''), 'custom');
    assert.equal(prepareFlowName('custom'), 'custom');
    assert.equal(prepareFlowName(' LangGraph '), 'langgraph');
    assert.equal(prepareFlowName('lang-graph'), 'custom');
  });
});

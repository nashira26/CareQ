/**
 * Parity: the same scripted model replies, played to the hand-built runAskAgent (through the real
 * createAskModel, with a fake callModel) and to the LangGraph version (fake chat models), must give
 * the same AskResult and the same sequence of model calls (model + tool mode). No Gemini calls:
 * retrieval is the live retrieveForAsk over an in-memory keyword index (no embedder).
 *
 *   npm test        (runs with the other server tests)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AIMessage } from '@langchain/core/messages';
import { ApiError } from '@google/genai';
import { AppFact, AskResult, FALLBACK_HEADING, NO_INFO, runAskAgent } from '../askAgent';
import { MemoryQueryStore, RetrieverDeps, StoredChunk, memoryChunkSource } from '../retrieval';
import { createAskModel } from '../askWiring';
import { CallModel, GeminiTimeoutError } from '../geminiModels';
import { runAskGraph } from './graph';
import { setFallbackSink } from '../fallbackEvents';
import { NUDGE_TEXT } from './nodes';
import type { AskRun, ChatLike } from './state';

// No network in these tests: any Gemini or embedding call would fail loudly
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network call in a unit test: ${String((input as { url?: string })?.url ?? input)}`);
}) as typeof fetch;

// ---------------- Fixtures (the same style as server/askAgent.test.ts) ----------------

const JK = 'on-00576';
const MACAULAY = 'on-0004062';
const chunk = (id: string, over: Partial<StoredChunk>): StoredChunk => ({
  chunkId: id,
  docKey: 'doc',
  text: '',
  heading: '',
  page: 1,
  embedding: null,
  scope: 'operator',
  operatorId: 'op',
  operatorName: 'Operator',
  appliesToCentreIds: [],
  docTitle: 'Parent Handbook',
  sourceUrl: null,
  sourceNote: null,
  retrieved: null,
  embeddingModel: '',
  embeddingDimensions: 0,
  createdAt: '',
  ...over,
});
const JK_WITHDRAW = chunk('telccs#20', {
  operatorId: 'toronto-early-learning-child-care-services',
  operatorName: 'Toronto Early Learning & Child Care Services (City of Toronto)',
  appliesToCentreIds: [JK],
  page: 20,
  heading: 'WITHDRAWING YOUR CHILD FROM CARE',
  text: 'We require two weeks written notice if you plan to withdraw your child from the centre for any reason.',
});
const MAC_WITHDRAW = chunk('macaulay#9', {
  operatorId: 'macaulay-centres-for-children',
  operatorName: 'Macaulay Centres for Children',
  appliesToCentreIds: [MACAULAY],
  page: 9,
  heading: 'WITHDRAWAL',
  text: 'Macaulay requires one month written notice to withdraw your child from the program.',
});
const deps = (): RetrieverDeps => ({ source: memoryChunkSource([JK_WITHDRAW, MAC_WITHDRAW]), queryStore: new MemoryQueryStore() });
const PRIYA_APP: AppFact = {
  childName: 'Anya',
  centreName: 'Jesse Ketchum Early Learning & Child Care Centre',
  status: 'Waitlisted',
  position: 4,
  reportedBy: 'Jesse Ketchum Early Learning & Child Care Centre',
  reportedDate: 'Nov 2',
  estimate: '4–6 months',
  simulated: true,
};

// ---------------- Scripted model replies, played to both agents ----------------

type Step =
  | { calls: { name: string; args: Record<string, unknown> }[] }
  | { text: string }
  | { fail: 'timeout' | 'hang' | 400 | 429 | 503 };
const search = (query: string, extra: Record<string, unknown> = {}): Step => ({ calls: [{ name: 'search_documents', args: { query, ...extra } }] });
const answer = (text: string, chunkId: string, quote: string, more: object = {}): Step => ({
  text: JSON.stringify({ sentences: [{ text, answersQuestion: true, sources: [{ chunkId, quote }], fromApplication: false, ...more }] }),
});
const NOINFO: Step = { text: '{"noInformation": true}' };
const PRIMARY = 'flash-lite';
const BACKUP = 'flash';

/** The hand-built loop's model calls, through the real createAskModel (main model, backup once). */
function currentFake(steps: Step[], log: string[]): CallModel {
  return async (_label, model, params) => {
    log.push(`${model}:${String(params.config?.toolConfig?.functionCallingConfig?.mode).toLowerCase()}`);
    const s = steps.shift() ?? { text: '' };
    if ('fail' in s) {
      if (s.fail === 'hang') return new Promise(() => {});
      if (s.fail === 'timeout') throw new GeminiTimeoutError(`${model} timed out`); // what callModel throws at 5 s
      throw new ApiError({ message: `HTTP ${s.fail}`, status: s.fail });
    }
    if ('calls' in s) return { functionCalls: s.calls, text: undefined, candidates: [{ content: { role: 'model', parts: s.calls.map((c) => ({ functionCall: c })) } }] } as any;
    return { functionCalls: undefined, text: s.text, candidates: [{ content: { role: 'model', parts: [{ text: s.text }] } }] } as any;
  };
}

/** The graph's chat models. A timeout is a reply that never comes (the agent node's own timer ends it). */
function graphFake(name: string, steps: Step[], log: string[]): ChatLike {
  return {
    bindTools: (_tools, { tool_choice }) => ({
      invoke: async () => {
        log.push(`${name}:${tool_choice}`);
        const s = steps.shift() ?? { text: '' };
        if ('fail' in s) {
          if (s.fail === 'timeout' || s.fail === 'hang') return new Promise<never>(() => {});
          throw Object.assign(new Error(`[GoogleGenerativeAI Error]: [${s.fail}]`), { status: s.fail });
        }
        if ('calls' in s) return new AIMessage({ content: '', tool_calls: s.calls.map((c, i) => ({ id: `call_${i}`, name: c.name, args: c.args, type: 'tool_call' as const })) });
        return new AIMessage({ content: s.text });
      },
    }),
  };
}

interface Case {
  question: string;
  centreId?: string;
  apps?: AppFact[];
  steps: Step[];
  deadlineMs?: number;
}

/** The "[ask] fallback ..." lines one agent writes while it answers (other console.warn lines pass through). */
async function fallbackLines<T>(run: () => Promise<T>): Promise<[T, string[]]> {
  const lines: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => (String(args[0]).startsWith('[ask] fallback') ? lines.push(args.join(' ')) : warn(...args));
  try {
    return [await run(), lines];
  } finally {
    console.warn = warn;
  }
}

/** Plays the same steps to both agents; returns both results, both call logs and both fallback log lines. */
async function both(
  c: Case
): Promise<{ current: AskResult; graph: AskResult; currentLog: string[]; graphLog: string[]; currentFallbackLog: string[]; graphFallbackLog: string[] }> {
  const getApplications = c.apps ? async () => c.apps! : undefined;
  const currentLog: string[] = [];
  const [current, currentFallbackLog] = await fallbackLines(() =>
    runAskAgent(
      { question: c.question, centreId: c.centreId, deps: deps(), getApplications },
      createAskModel(PRIMARY, BACKUP, currentFake(structuredClone(c.steps), currentLog)),
      c.deadlineMs
    )
  );
  const graphLog: string[] = [];
  const graphSteps = structuredClone(c.steps);
  const run: AskRun = {
    centreId: c.centreId,
    deps: deps(),
    getApplications,
    models: {
      // 30 ms stands in for the 5 s turn limit (the live fake throws the timeout at once)
      primary: { name: PRIMARY, chat: graphFake(PRIMARY, graphSteps, graphLog), timeoutMs: 30 },
      backup: { name: BACKUP, chat: graphFake(BACKUP, graphSteps, graphLog), timeoutMs: 30 },
    },
  };
  const [graph, graphFallbackLog] = await fallbackLines(() => runAskGraph(c.question, run, undefined, c.deadlineMs));
  return { current, graph, currentLog, graphLog, currentFallbackLog, graphFallbackLog };
}

const same = (r: Awaited<ReturnType<typeof both>>) => {
  assert.deepEqual(r.graph, r.current, 'same AskResult');
  assert.deepEqual(r.graphLog, r.currentLog, 'same model calls (model:tool mode)');
  assert.deepEqual(r.graphFallbackLog, r.currentFallbackLog, 'same [ask] fallback log line');
  assert.equal(r.graphFallbackLog.length, r.graph.aiMode === 'fallback' ? 1 : 0, 'one log line per fallback, none otherwise');
};

const Q_WITHDRAW = 'How much notice do I need to give to withdraw?';
const QUOTE = 'two weeks written notice';

// ---------------- The tests ----------------

test('answer: one search, then a cited answer', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), answer('You need to give two weeks written notice.', JK_WITHDRAW.chunkId, QUOTE)] });
  same(r);
  assert.equal(r.graph.aiMode, 'gemini');
  assert.equal(r.graph.citations[0].quote, QUOTE);
  assert.deepEqual(r.graphLog, [`${PRIMARY}:auto`, `${PRIMARY}:auto`]);
});

test('nudge: "no information" after one search -> one more search, then the answer', async () => {
  const r = await both({
    question: Q_WITHDRAW,
    centreId: JK,
    steps: [search('cancellation'), NOINFO, search('withdraw notice'), answer('You need to give two weeks written notice.', JK_WITHDRAW.chunkId, QUOTE)],
  });
  same(r);
  assert.equal(r.graph.answer, 'You need to give two weeks written notice.');
  // the 4th turn has used both tool calls: tools NONE
  assert.deepEqual(r.graphLog, [`${PRIMARY}:auto`, `${PRIMARY}:auto`, `${PRIMARY}:auto`, `${PRIMARY}:none`]);
});

test('nudge happens once: "no information" again -> the exact refusal', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('cancellation'), NOINFO, search('withdraw notice'), NOINFO] });
  same(r);
  assert.equal(r.graph.answer, NO_INFO);
  assert.equal(r.graphLog.length, 4);
});

test('no nudge for a "when will I…" question', async () => {
  const r = await both({ question: 'When would we have to give notice?', centreId: JK, steps: [search('notice'), NOINFO] });
  same(r);
  assert.equal(r.graph.answer, NO_INFO);
});

test('no nudge when "no information" comes with no search at all', async () => {
  const r = await both({ question: 'Do you offer swimming lessons?', centreId: JK, steps: [NOINFO] });
  same(r);
  assert.equal(r.graphLog.length, 1);
});

test('backup: primary times out after passages were found -> backup answers with tools NONE', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), { fail: 'timeout' }, answer('Give two weeks written notice.', JK_WITHDRAW.chunkId, QUOTE)] });
  same(r);
  assert.equal(r.graph.modelUsed, BACKUP);
  assert.deepEqual(r.graphLog, [`${PRIMARY}:auto`, `${PRIMARY}:auto`, `${BACKUP}:none`]);
});

test('backup: primary overloaded (503) before any search -> backup searches (tools AUTO) and stays on', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [{ fail: 503 }, search('withdraw notice'), answer('Give two weeks written notice.', JK_WITHDRAW.chunkId, QUOTE)] });
  same(r);
  assert.deepEqual(r.graphLog, [`${PRIMARY}:auto`, `${BACKUP}:auto`, `${BACKUP}:auto`]);
});

test('backup: 429 is retried too', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), { fail: 429 }, answer('Give two weeks written notice.', JK_WITHDRAW.chunkId, QUOTE)] });
  same(r);
  assert.equal(r.graph.modelUsed, BACKUP);
});

test('no backup for a non-retryable error (400) -> fallback', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [{ fail: 400 }] });
  same(r);
  assert.equal(r.graph.aiMode, 'fallback');
  assert.equal(r.graph.fallbackReason, 'error');
  assert.equal(r.graphLog.length, 1);
  assert.deepEqual(r.graphFallbackLog, [`[ask] fallback error: HTTP 400 (${PRIMARY})`]);
});

test('the backup fails too -> fallback with the passages already found', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), { fail: 'timeout' }, { fail: 503 }] });
  same(r);
  assert.equal(r.graph.aiMode, 'fallback');
  assert.ok(r.graph.answer.startsWith(FALLBACK_HEADING));
  assert.deepEqual(r.graphFallbackLog, [`[ask] fallback error: HTTP 503 (${BACKUP})`]);
});

test('the backup is out of quota (429) after a timeout -> logged as HTTP 429 with the backup name', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), { fail: 'timeout' }, { fail: 429 }] });
  same(r);
  assert.deepEqual(r.graphFallbackLog, [`[ask] fallback error: HTTP 429 (${BACKUP})`]);
});

test('an answer that is not the JSON -> fallback logged as "unreadable answer"', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), { text: 'Two weeks, I think.' }] });
  same(r);
  assert.deepEqual(r.graphFallbackLog, ['[ask] fallback error: unreadable answer']);
});

test('15 s deadline (here 200 ms): a turn that never answers -> fallback "timeout"', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [{ fail: 'hang' }], deadlineMs: 200 });
  same(r);
  assert.equal(r.graph.fallbackReason, 'timeout');
  assert.deepEqual(r.graphFallbackLog, ['[ask] fallback timeout: timeout']);
});

test('r9 bug, in both: a tool call on the tools-NONE turn -> fallback passages, not the refusal', async () => {
  const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw'), search('notice'), search('withdraw notice again')] });
  same(r);
  assert.equal(r.graph.aiMode, 'fallback');
  assert.ok(r.graph.answer.startsWith(FALLBACK_HEADING));
  assert.deepEqual(r.graphLog, [`${PRIMARY}:auto`, `${PRIMARY}:auto`, `${PRIMARY}:none`]);
  assert.deepEqual(r.graphFallbackLog, ['[ask] fallback error: tool limit']);
});

test('tool cap: 3 calls in one turn -> the 3rd gets "Tool limit reached" and is not counted as used', async () => {
  const r = await both({
    question: Q_WITHDRAW,
    centreId: JK,
    steps: [{ calls: [{ name: 'search_documents', args: { query: 'a' } }, { name: 'search_documents', args: { query: 'withdraw' } }, { name: 'get_my_application', args: {} }] }, answer('Give two weeks written notice.', JK_WITHDRAW.chunkId, QUOTE)],
  });
  same(r);
  assert.deepEqual(r.graph.toolsUsed, ['search_documents']);
});

test('centre scope: a centre the model names is ignored; a quote from another centre is dropped', async () => {
  const r = await both({
    question: "What is Macaulay's withdrawal notice policy?",
    centreId: JK,
    steps: [search('Macaulay withdrawal notice', { centreId: MACAULAY }), answer('Macaulay requires one month.', MAC_WITHDRAW.chunkId, 'one month written notice to withdraw')],
  });
  same(r);
  assert.equal(r.graph.answer, NO_INFO);
  assert.ok(r.graph.citations.every((c) => !/Macaulay/.test(c.operatorName)));
});

test('classify: a prediction question is refused by the rule, no model call', async () => {
  const r = await both({ question: 'Will my fee subsidy application be approved?', centreId: JK, apps: [PRIYA_APP], steps: [] });
  same(r);
  assert.equal(r.graph.aiMode, 'rule');
  assert.equal(r.graph.answer, NO_INFO);
  assert.equal(r.graphLog.length, 0);
});

test('classify: a queue question from a parent -> her application lines, no model call', async () => {
  const r = await both({ question: 'Where am I on the list?', centreId: JK, apps: [PRIYA_APP], steps: [] });
  same(r);
  assert.match(r.graph.answer, /Position #4/);
  assert.equal(r.graphLog.length, 0);
});

test('get_my_application through the model: fromApplication -> the server-written lines', async () => {
  const r = await both({
    question: "What does my daughter's application say?",
    centreId: JK,
    apps: [PRIYA_APP],
    steps: [{ calls: [{ name: 'get_my_application', args: {} }] }, { text: JSON.stringify({ sentences: [{ text: 'You are #1.', fromApplication: true, answersQuestion: true }] }) }],
  });
  same(r);
  assert.match(r.graph.answer, /Position #4/);
  assert.doesNotMatch(r.graph.answer, /#1/);
});

test('the eval runners (scripts/askDirect.currentAgent, server/askGraph/runner.graphAgent) use the route\'s models and agree', async () => {
  const { currentAgent } = await import('../../scripts/askDirect');
  const { graphAgent } = await import('./runner');
  const { modelsFor } = await import('../geminiModels');
  const { primary } = modelsFor('ask-careq');
  const steps: Step[] = [search('withdraw notice'), answer('You need to give two weeks written notice.', JK_WITHDRAW.chunkId, QUOTE)];
  const currentLog: string[] = [];
  const graphLog: string[] = [];
  const graphSteps = structuredClone(steps);
  const current = await currentAgent(deps(), currentFake(structuredClone(steps), currentLog))(Q_WITHDRAW, JK, undefined);
  const graph = await graphAgent(deps(), (name) => graphFake(name, graphSteps, graphLog))(Q_WITHDRAW, JK, undefined);
  assert.deepEqual(graph, current);
  assert.deepEqual(graphLog, currentLog);
  assert.equal(current.modelUsed, primary);
});

test("the graph's nudge text is runAskAgent's, word for word", () => {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'askAgent.ts'), 'utf8');
  assert.ok(source.includes(`text: '${NUDGE_TEXT}'`), 'NUDGE_TEXT must match the message in server/askAgent.ts');
});

// ---------------- Fallback events (server/fallbackEvents.ts) ----------------

test('fallback events: one per agent, with flow, cause and the backup model; no question text', async () => {
  const events: Record<string, unknown>[] = [];
  setFallbackSink(() => ({ insertOne: async (doc: Record<string, unknown>) => (events.push(doc), {}) }) as never);
  try {
    const r = await both({ question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), { fail: 'timeout' }, { fail: 503 }] });
    await new Promise((res) => setTimeout(res, 0));
    assert.equal(r.graph.aiMode, 'fallback');
    assert.deepEqual(
      events.map(({ at: _at, ...e }) => e),
      [
        { feature: 'ask', flow: 'custom', step: null, cause: 'HTTP 503', model: BACKUP },
        { feature: 'ask', flow: 'langgraph', step: null, cause: 'HTTP 503', model: BACKUP },
      ]
    );
    assert.ok(!JSON.stringify(events).includes(Q_WITHDRAW));
  } finally {
    setFallbackSink(null);
  }
});

test('fallback events: recording that throws changes nothing in either agent', async () => {
  const c = { question: Q_WITHDRAW, centreId: JK, steps: [search('withdraw notice'), { fail: 'timeout' as const }, { fail: 503 as const }] };
  const plain = await both(structuredClone(c));
  setFallbackSink(() => ({ insertOne: () => { throw new Error('database down'); } }) as never);
  try {
    const quiet = console.warn;
    console.warn = () => {};
    const broken = await both(structuredClone(c)).finally(() => (console.warn = quiet));
    assert.deepEqual(broken.current, plain.current);
    assert.deepEqual(broken.graph, plain.graph);
  } finally {
    setFallbackSink(null);
  }
});

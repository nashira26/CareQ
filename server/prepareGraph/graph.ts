/**
 * Prepare with AI as a LangGraph graph (not connected to any endpoint yet):
 *
 *   START -> load --(invalid input)--> END
 *                 \-> match --> check --> draft --> pause --(approve)--> submit --> END
 *                       |                  |  ^      |--(rewrite)--> draft
 *                       |                  |  |      \--(anything else: cancel)--> cancelled --> END
 *                       \--(Gemini fails)--+--> fallback --> check (after match) | pause (after draft)
 *
 * The pause is a LangGraph interrupt: the run stops, the checkpointer saves it, and a later request
 * resumes it with the parent's answer. Nothing is ever submitted without "approve" from the owner.
 */
import { Command, END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { TRACING_ENV_VARS } from '../askGraph/graph';
import { PREPARE_DEADLINE_MS, cancelled, check, draft, fallback, load, match, pause, pausePayload, submit } from './nodes';
import { PrepareState, type PrepareDeps, type PrepareGraphState } from './state';

// LangSmith tracing stays off whatever the environment says (as for Ask CareQ): data goes to Gemini only.
for (const name of TRACING_ENV_VARS) process.env[name] = 'false';

const afterLoad = (s: PrepareGraphState) => (s.input ? 'match' : END);
const afterMatch = (s: PrepareGraphState) => (s.failedStep === 'match' ? 'fallback' : 'check');
const afterDraft = (s: PrepareGraphState) => (s.failedStep === 'draft' ? 'fallback' : 'pause');
/** fallback filled in the checklist (match failed: on to check) or the fields and note (draft failed: on to the pause). */
const afterFallback = (s: PrepareGraphState) => (s.failedStep === 'match' ? 'check' : 'pause');
const afterPause = (s: PrepareGraphState) =>
  s.decision?.action === 'approve' ? 'submit' : s.decision?.action === 'rewrite' ? 'draft' : 'cancelled';

/** The graph, with its dependencies passed in (server.ts in commit 4; fakes in tests). */
export function buildPrepareGraph(deps: PrepareDeps, checkpointer: BaseCheckpointSaver) {
  return new StateGraph(PrepareState)
    .addNode('load', load)
    .addNode('match', match(deps))
    .addNode('check', check)
    .addNode('draft', draft(deps))
    .addNode('fallback', fallback)
    .addNode('pause', pause)
    .addNode('submit', submit(deps))
    .addNode('cancelled', cancelled)
    .addEdge(START, 'load')
    .addConditionalEdges('load', afterLoad, ['match', END])
    .addConditionalEdges('match', afterMatch, ['check', 'fallback'])
    .addEdge('check', 'draft')
    .addConditionalEdges('draft', afterDraft, ['pause', 'fallback'])
    .addConditionalEdges('fallback', afterFallback, ['check', 'pause'])
    .addConditionalEdges('pause', afterPause, ['submit', 'draft', 'cancelled'])
    .addEdge('submit', END)
    .addEdge('cancelled', END)
    .compile({ checkpointer });
}
export type PrepareGraph = ReturnType<typeof buildPrepareGraph>;

/** One run per application draft. Commit 4 derives it only from an applicationId the signed-in parent owns. */
export const prepareThreadId = (applicationId: string) => `prepare:${applicationId}`;

export type PrepareRunResult =
  | { status: 'awaiting approval'; result: ReturnType<typeof pausePayload> }
  | { status: 'submitted' | 'cancelled' | 'invalid input' };

const configFor = (applicationId: string) => ({
  configurable: { thread_id: prepareThreadId(applicationId), deadline: Date.now() + PREPARE_DEADLINE_MS },
});

function toResult(state: PrepareGraphState & { __interrupt__?: { value?: unknown }[] }): PrepareRunResult {
  const paused = state.__interrupt__?.[0];
  if (paused) return { status: 'awaiting approval', result: paused.value as ReturnType<typeof pausePayload> };
  return { status: state.outcome === 'submitted' || state.outcome === 'invalid input' ? state.outcome : 'cancelled' };
}

/** Runs load -> … -> pause for a new preparation. */
export async function startPrepare(graph: PrepareGraph, run: { applicationId: string; accountId: string; body: unknown }): Promise<PrepareRunResult> {
  const state = await graph.invoke({ applicationId: run.applicationId, accountId: run.accountId, raw: run.body }, configFor(run.applicationId));
  return toResult(state as any);
}

/** Resumes a paused run with the parent's answer; `by` is the signed-in account (from the session, never the body). */
export async function resumePrepare(
  graph: PrepareGraph,
  applicationId: string,
  answer: { action: string; note?: string; by: string }
): Promise<PrepareRunResult> {
  const state = await graph.invoke(new Command({ resume: answer }), configFor(applicationId));
  return toResult(state as any);
}

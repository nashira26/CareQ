/**
 * Prepare with AI as a LangGraph graph (PREPARE_FLOW=langgraph; routes in routes.ts):
 *
 *   START -> load --(invalid input)--> END
 *                 \-> match --> check --> draft --> pause --(owner: approve)--> submit --> END
 *                       |                  |  ^      |--(owner: rewrite)--> draft
 *                       |                  |  |      |--(owner: anything else)--> cancelled --> END
 *                       |                  |  |      \--(not the owner)--> pause (still waiting, unchanged)
 *                       \--(Gemini fails)--+--> fallback --> check (after match) | pause (after draft)
 *
 * The pause is a LangGraph interrupt: the run stops, the checkpointer saves it (IDs, statuses and the
 * draft note only), and a later request resumes it with the parent's answer. Nothing is ever submitted
 * without "approve" from the owner.
 */
import { Command, END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { TRACING_ENV_VARS } from '../askGraph/graph';
import type { PrepareInput } from '../../src/lib/prepareApplication';
import { PREPARE_DEADLINE_MS, cancelled, check, draft, fallback, load, match, pause, preparedResult, submit } from './nodes';
import { PrepareState, type PrepareDeps, type PrepareGraphState } from './state';

// LangSmith tracing stays off whatever the environment says (as for Ask CareQ): data goes to Gemini only.
for (const name of TRACING_ENV_VARS) process.env[name] = 'false';

const afterLoad = (s: PrepareGraphState) => (s.input ? 'match' : END);
const afterMatch = (s: PrepareGraphState) => (s.failedStep === 'match' ? 'fallback' : 'check');
const afterDraft = (s: PrepareGraphState) => (s.failedStep === 'draft' ? 'fallback' : 'pause');
/** fallback filled in the checklist (match failed: on to check) or the fields and note (draft failed: on to the pause). */
const afterFallback = (s: PrepareGraphState) => (s.failedStep === 'match' ? 'check' : 'pause');

/** The graph, with its dependencies passed in (server.ts via routes.ts; fakes in tests). */
export function buildPrepareGraph(deps: PrepareDeps, checkpointer: BaseCheckpointSaver) {
  return new StateGraph(PrepareState)
    .addNode('load', load)
    .addNode('match', match(deps))
    .addNode('check', check)
    .addNode('draft', draft(deps))
    .addNode('fallback', fallback)
    // pause routes itself (Command goto): submit, draft, cancelled, or pause again for a non-owner
    .addNode('pause', pause, { ends: ['submit', 'draft', 'cancelled', 'pause'] })
    .addNode('submit', submit(deps))
    .addNode('cancelled', cancelled)
    .addEdge(START, 'load')
    .addConditionalEdges('load', afterLoad, ['match', END])
    .addConditionalEdges('match', afterMatch, ['check', 'fallback'])
    .addEdge('check', 'draft')
    .addConditionalEdges('draft', afterDraft, ['pause', 'fallback'])
    .addConditionalEdges('fallback', afterFallback, ['check', 'pause'])
    .addEdge('submit', END)
    .addEdge('cancelled', END)
    .compile({ checkpointer });
}
export type PrepareGraph = ReturnType<typeof buildPrepareGraph>;

/** One run per application draft. routes.ts builds it only after checking the signed-in parent owns the application. */
export const prepareThreadId = (applicationId: string) => `prepare:${applicationId}`;

export type PrepareRunResult =
  | { status: 'awaiting approval'; result: ReturnType<typeof preparedResult> }
  | { status: 'submitted' | 'cancelled' | 'invalid input' };

/** Per request, never saved: thread, time budget, and the body or rewrite data (see PrepareRunConfig). */
const configFor = (applicationId: string, extra: { body?: unknown; rewrite?: { input: PrepareInput; note: string } } = {}) => ({
  configurable: { thread_id: prepareThreadId(applicationId), deadline: Date.now() + PREPARE_DEADLINE_MS, ...extra },
});

/** Paused: the result comes from this request's state in memory (the saved interrupt value is only a marker). */
function toResult(state: PrepareGraphState & { __interrupt__?: unknown[] }): PrepareRunResult {
  if (state.__interrupt__?.length) return { status: 'awaiting approval', result: preparedResult(state) };
  return { status: state.outcome === 'submitted' || state.outcome === 'invalid input' ? state.outcome : 'cancelled' };
}

/** Runs load -> … -> pause for a new preparation. */
export async function startPrepare(graph: PrepareGraph, run: { applicationId: string; accountId: string; body: unknown }): Promise<PrepareRunResult> {
  // The graph input is saved with the run: IDs only. The body goes in the run config.
  const state = await graph.invoke({ applicationId: run.applicationId, accountId: run.accountId }, configFor(run.applicationId, { body: run.body }));
  return toResult(state as any);
}

/**
 * Resumes a paused run with the parent's answer. `by` is the signed-in account (from the session, never
 * the body). The resume value is saved with the run, so it holds the action and IDs only; a rewrite's
 * input (rebuilt from the database by the caller) and request text go in the run config.
 */
export async function resumePrepare(
  graph: PrepareGraph,
  applicationId: string,
  answer: { action: string; by: string },
  rewrite?: { input: PrepareInput; note: string }
): Promise<PrepareRunResult> {
  const command = new Command({ resume: { action: answer.action, by: answer.by } });
  // (cast: Command's generic node names don't line up with the compiled graph's; the shape is the documented one)
  const state = await graph.invoke(command as Parameters<PrepareGraph['invoke']>[0], configFor(applicationId, rewrite ? { rewrite } : {}));
  return toResult(state as any);
}

/** Saved progress for this application: none, waiting for the parent, or finished. */
export async function prepareRunState(graph: PrepareGraph, applicationId: string): Promise<'none' | 'awaiting approval' | 'finished'> {
  const snapshot = await graph.getState({ configurable: { thread_id: prepareThreadId(applicationId) } });
  if (!snapshot.config?.configurable?.checkpoint_id) return 'none';
  return snapshot.tasks.some((t) => t.interrupts.length > 0) ? 'awaiting approval' : 'finished';
}

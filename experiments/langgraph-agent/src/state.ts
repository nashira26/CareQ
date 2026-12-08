/**
 * What passes between the graph's nodes. Each field has a reducer: how a node's partial update is
 * merged into the state (append, add, merge by key, or replace).
 *
 * Kept OUT of state on purpose (read-only run config instead, see AskRun): the centre, the retriever
 * and the parent's application lookup. Nodes can't change them, and neither can the model.
 */
import { Annotation } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';
import type { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import type { AppFact, AskPassage, AskResult, RetrievalMode } from '../../../server/askAgent';
import type { RetrieverDeps } from '../../../server/retrieval';

const replace = <T>(fallback: () => T) => Annotation<T>({ reducer: (_old, next) => next, default: fallback });

export const AskState = Annotation.Root({
  /** Trimmed to 500 characters by the caller, as /api/ask-careq does. */
  question: replace<string>(() => ''),
  /** The Gemini conversation: the first user message, then model turns and tool results (appended). */
  messages: Annotation<BaseMessage[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  /** Every retrieved passage by chunkId: check (finaliseAnswer) only accepts quotes from these. */
  passages: Annotation<Record<string, AskPassage>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
  /** The parent's applications once get_my_application ran, else null. */
  apps: replace<AppFact[] | null>(() => null),
  /** Tool calls so far (the cap is MAX_TOOL_CALLS = 2), and their names in order. */
  toolCalls: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  toolCallNames: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  /** Distinct tool names, for the result (same as runAskAgent's toolsUsed). */
  toolsUsed: Annotation<string[]>({ reducer: (a, b) => [...new Set([...a, ...b])], default: () => [] }),
  retrievalMode: replace<RetrievalMode>(() => 'none'),
  notice: replace<string | undefined>(() => undefined),
  /** Model that answered the last turn. */
  modelUsed: replace<string | null>(() => null),
  /** Epoch ms: start + ASK_DEADLINE_MS (15 s). */
  deadline: replace<number>(() => 0),
  /** Set when Gemini fails, times out or its answer can't be read: routes to fallback. */
  fallbackReason: replace<'timeout' | 'error' | undefined>(() => undefined),
  /** The final answer, same shape as runAskAgent's. Set by classify, check or fallback. */
  result: replace<AskResult | null>(() => null),
});
export type AskGraphState = typeof AskState.State;
export type AskGraphUpdate = typeof AskState.Update;

/** Set by the server (or the eval) for one question. Read-only for every node; never seen by the model. */
export interface AskRun {
  /** From the request (the centre page). The only centre search_documents ever uses. */
  centreId?: string;
  deps: RetrieverDeps;
  /** Present only for a signed-in parent on a centre page. */
  getApplications?: () => Promise<import('../../../server/askAgent').AppFact[]>;
  /** The chat model (skeleton: the first model only; backup switching comes next). */
  model: ChatGoogleGenerativeAI;
  modelName: string;
}

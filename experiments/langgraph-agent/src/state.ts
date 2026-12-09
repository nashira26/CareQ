/**
 * What passes between the graph's nodes. Each field has a reducer: how a node's partial update is
 * merged into the state (append, add, merge by key, or replace).
 *
 * Kept OUT of state on purpose (read-only run config instead, see AskRun): the centre, the retriever
 * and the parent's application lookup. Nodes can't change them, and neither can the model.
 */
import { Annotation } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';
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
  /** Which model the next turn uses: primary until it fails once (timeout / 429 / 503), then backup for good. */
  currentModel: replace<'primary' | 'backup'>(() => 'primary'),
  /** The "search again with other words" nudge happened (at most once). */
  nudged: replace<boolean>(() => false),
  /** Model turns so far (runAskAgent allows MAX_TOOL_CALLS + 2 = 4). */
  turns: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  /** Epoch ms: start + ASK_DEADLINE_MS (15 s). */
  deadline: replace<number>(() => 0),
  /** Set when Gemini fails, times out or its answer can't be read: routes to fallback. */
  fallbackReason: replace<'timeout' | 'error' | undefined>(() => undefined),
  /** The failure type for the log line, the same text as the live agent's (live askFailureKind). */
  fallbackKind: replace<string | undefined>(() => undefined),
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
  /** First model and backup, as modelsFor('ask-careq') gives them (flash-lite, then flash). */
  models: { primary: ModelSlot; backup: ModelSlot };
}

/**
 * What the agent node needs from a chat model: bind the two tools with a tool mode, then one call.
 * ChatGoogleGenerativeAI fits; unit tests pass a scripted fake.
 */
export interface ChatLike {
  bindTools(tools: object[], options: { tool_choice: 'auto' | 'none' }): { invoke(messages: BaseMessage[], options?: { signal?: AbortSignal }): Promise<BaseMessage> };
}
export interface ModelSlot {
  name: string;
  chat: ChatLike;
  /** Per-turn limit: ASK_TURN_TIMEOUT_MS (5 s) for the primary, GEMINI_FALLBACK_TIMEOUT_MS (10 s) for the backup. */
  timeoutMs: number;
}

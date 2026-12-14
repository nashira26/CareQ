/**
 * The graph's nodes. Each one is a thin shell around the shared functions in server/askAgent.ts:
 * the graph decides the ORDER of steps, the existing code decides what each step does.
 */
import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage, type ToolCall } from '@langchain/core/messages';
import {
  AVAILABILITY_Q,
  AskContext,
  AskPassage,
  BASIC_SEARCH_NOTICE_FOR_GRAPH,
  MAX_TOOL_CALLS,
  POSITION_Q,
  SYSTEM_INSTRUCTION,
  TOOL_DECLARATIONS,
  WHEN_Q,
  answerQueueQuestion,
  askDebug,
  askFailureKind,
  askFallback,
  finaliseAnswer,
  logAskFallback,
  withAskModel,
  parseModelAnswer,
  passageForModel,
  retrieveForAsk,
  short,
} from './shared';
import type { AskGraphState, AskGraphUpdate, AskRun, ModelSlot } from './state';
import { askCauseAndModel, recordFallback } from '../fallbackEvents';

/** The run config the server set for this question (centre, retriever, application lookup, models). */
export const runOf = (config: LangGraphRunnableConfig): AskRun => config.configurable?.run as AskRun;

/** The same AskContext runAskAgent receives, built from the run config (never from the model). */
const contextOf = (state: AskGraphState, run: AskRun): AskContext => ({
  question: state.question,
  centreId: run.centreId,
  deps: run.deps,
  getApplications: run.getApplications,
});

export class GraphTimeout extends Error {}
/** Give up on p at `until` (epoch ms): the 15 s deadline, or the end of a model turn. */
const before = <T>(p: Promise<T>, until: number): Promise<T> => {
  const ms = until - Date.now();
  if (ms <= 0) return Promise.reject(new GraphTimeout('Ask CareQ ran out of time'));
  let t: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => (t = setTimeout(() => reject(new GraphTimeout('Ask CareQ ran out of time')), ms)))]).finally(() => clearTimeout(t));
};
const reasonOf = (err: unknown): 'timeout' | 'error' =>
  err instanceof GraphTimeout || (err as Error)?.name === 'AbortError' || (err as Error)?.name === 'TimeoutError' || /timed? ?out|aborted/i.test((err as Error)?.message ?? '') ? 'timeout' : 'error';
/** Route to fallback, with the failure type for the log line (live askFailureKind). */
const failed = (err: unknown) => {
  const reason = reasonOf(err);
  return { fallbackReason: reason, fallbackKind: askFailureKind(err, reason) };
};

/**
 * Same rule as server/geminiModels.isRetryable: our own turn timeout, or Gemini overloaded / rate
 * limited. The LangChain wrapper keeps Google's HTTP status on the error (GoogleGenerativeAIFetchError.status).
 */
export const isRetryableGraphError = (err: unknown): boolean => {
  const status = (err as { status?: unknown })?.status;
  return err instanceof GraphTimeout || status === 429 || status === 503;
};

// ---------------- classify ----------------

/**
 * The existing code rules, no model: answerQueueQuestion refuses predictions / guarantees
 * (isPredictionQuestion) and answers queue questions (isQueueQuestion) from the parent's own
 * application, or refuses. A result here ends the graph; null sends the question to the agent.
 */
export async function classify(state: AskGraphState, config: LangGraphRunnableConfig): Promise<AskGraphUpdate> {
  const rule = await answerQueueQuestion(contextOf(state, runOf(config)));
  return rule ? { result: rule } : {};
}

// ---------------- agent ----------------

/** The same two tools Gemini sees today (names, descriptions, schemas), in LangChain's format. */
const TOOLS = TOOL_DECLARATIONS.map((d) => ({
  type: 'function' as const,
  function: { name: d.name!, description: d.description!, parameters: d.parametersJsonSchema as Record<string, unknown> },
}));

/** runAskAgent's loop runs at most MAX_TOOL_CALLS tool turns + 1 nudge + the answer. */
export const MAX_TURNS = MAX_TOOL_CALLS + 2;

/**
 * One model call, cut off at `timeoutMs` (or the deadline). The limit is enforced by racing our own
 * timer: @langchain/google-genai 2.3.8 accepts an abort signal but does not stop the request with it
 * (a 300 ms signal let a call run 35.7 s on 2026-12-08).
 */
const callTurn = (slot: ModelSlot, toolChoice: 'auto' | 'none', messages: BaseMessage[], timeoutMs: number, deadline: number) => {
  const started = Date.now();
  const others = inFlight++;
  let timedOut = false;
  const call = slot.chat.bindTools(TOOLS, { tool_choice: toolChoice }).invoke([new SystemMessage(SYSTEM_INSTRUCTION), ...messages], { signal: AbortSignal.timeout(Math.max(1, timeoutMs)) });
  // The request itself, even after its turn has given up on it: a slow call finishes late, a stuck one never does
  call.then(() => 'ok', callOutcome).then((outcome) => {
    inFlight--;
    if (timedOut) console.log(`[ask-graph] ${slot.name} tools ${toolChoice}: finished late: ${outcome} ${Date.now() - started}ms after it started`);
  });
  return before(call, Math.min(Date.now() + timeoutMs, deadline)).then(
    (reply) => {
      console.log(`[ask-graph] ${slot.name} tools ${toolChoice}: ok in ${Date.now() - started}ms (other calls in flight: ${others})`);
      return reply;
    },
    (err) => {
      timedOut = err instanceof GraphTimeout;
      console.log(`[ask-graph] ${slot.name} tools ${toolChoice}: ${callOutcome(err)} after ${Date.now() - started}ms (other calls in flight: ${others})`);
      throw err;
    }
  );
};

/** Model requests started and not yet finished, across all questions (a timed-out request keeps running). */
let inFlight = 0;
const callOutcome = (err: unknown): string => {
  const status = (err as { status?: unknown })?.status;
  if (err instanceof GraphTimeout) return 'timeout';
  return status ? `HTTP ${status}` : `error (${String((err as Error)?.message ?? err).slice(0, 80)})`;
};

/**
 * One Gemini turn. Gemini decides: call search_documents, call get_my_application, or answer.
 * Same settings as runAskAgent: the same system prompt, temperature 0, low thinking (set on the
 * model), tools AUTO until 2 tool calls are used, then NONE (it must answer).
 *
 * Backup model, the same rule as server/askWiring.createAskModel: if the primary fails with a
 * retryable error (timeout, 429, 503), the backup has a different name and 2 s+ are left, the same
 * turn is retried once on the backup, which is then used for every later turn. If a search already
 * returned passages, that retry has tools NONE: the backup answers from them.
 */
export async function agent(state: AskGraphState, config: LangGraphRunnableConfig): Promise<AskGraphUpdate> {
  const run = runOf(config);
  if (state.turns >= MAX_TURNS) return { fallbackReason: 'error', fallbackKind: 'tool limit' }; // runAskAgent: "no answer after the tool limit"
  const remaining = () => state.deadline - Date.now();
  if (remaining() <= 0) return { fallbackReason: 'timeout', fallbackKind: 'timeout' };
  const noMoreTools = state.toolCalls >= MAX_TOOL_CALLS;
  const mode = noMoreTools ? 'none' : 'auto';
  const { primary, backup } = run.models;
  const slot = state.currentModel === 'primary' ? primary : backup;
  try {
    const reply = await callTurn(slot, mode, state.messages, Math.min(slot.timeoutMs, remaining()), state.deadline);
    return { messages: [reply], modelUsed: slot.name, turns: 1 };
  } catch (err) {
    if (state.currentModel !== 'primary' || primary.name === backup.name || !isRetryableGraphError(err) || remaining() < 2000) return { ...failed(withAskModel(err, slot.name)), turns: 1 };
    const status = (err as { status?: number })?.status;
    console.warn(`[gemini] ask-careq: ${primary.name} failed (${status ? `HTTP ${status}` : 'timeout'}); retrying with ${backup.name}`);
    const hasPassages = Object.keys(state.passages).length > 0;
    try {
      const reply = await callTurn(backup, hasPassages ? 'none' : mode, state.messages, Math.min(backup.timeoutMs, remaining()), state.deadline);
      return { messages: [reply], modelUsed: backup.name, currentModel: 'backup', turns: 1 };
    } catch (err2) {
      return { ...failed(withAskModel(err2, backup.name)), currentModel: 'backup', turns: 1 };
    }
  }
}

/** The model's tool calls on its last turn; ignored once the cap is reached (as runAskAgent does). */
export const pendingCalls = (state: AskGraphState): ToolCall[] => {
  const last = state.messages.at(-1);
  if (!AIMessage.isInstance(last) || state.toolCalls >= MAX_TOOL_CALLS) return [];
  return last.tool_calls ?? [];
};

// ---------------- tools ----------------

/**
 * Runs the model's tool calls with the live functions. search_documents -> retrieveForAsk with the
 * centre from the run config; the model's own arguments only give the query text (any centre it
 * names is ignored). get_my_application -> the server's lookup for the signed-in parent.
 * Calls past the cap of 2 get "Tool limit reached; answer now." (as today).
 */
export async function tools(state: AskGraphState, config: LangGraphRunnableConfig): Promise<AskGraphUpdate> {
  const run = runOf(config);
  const messages: ToolMessage[] = [];
  const passages: Record<string, AskPassage> = {};
  const toolCallNames: string[] = [];
  const toolsUsed: string[] = [];
  let apps: AskGraphState['apps'] | undefined;
  let mode = state.retrievalMode;
  let notice = state.notice;
  let used = state.toolCalls;
  const update = (): AskGraphUpdate => ({
    messages,
    passages,
    toolCalls: used - state.toolCalls,
    toolCallNames,
    toolsUsed,
    retrievalMode: mode,
    notice,
    ...(apps !== undefined ? { apps } : {}),
  });
  try {
    for (const call of pendingCalls(state)) {
      let result: object;
      if (used >= MAX_TOOL_CALLS) result = { error: 'Tool limit reached; answer now.' };
      else {
        toolsUsed.push(call.name); // runAskAgent counts a tool as used only when it runs
        if (call.name === 'search_documents') {
          const query = typeof call.args?.query === 'string' && call.args.query.trim() ? call.args.query.slice(0, 300) : state.question;
          askDebug(`search_documents("${query}") centre ${run.centreId ?? '-'}`);
          const r = await before(retrieveForAsk(query, run.centreId, run.deps), state.deadline);
          askDebug(`  -> ${r.mode}: ${r.passages.map((p) => p.chunkId).join(', ') || 'no passages'}`);
          if (mode === 'none' || r.mode === 'keyword') mode = r.mode;
          notice = notice ?? r.notice;
          for (const p of r.passages) passages[p.chunkId] = p;
          result = r.passages.length ? { passages: r.passages.map(passageForModel) } : { passages: [], note: 'No relevant passages found.' };
        } else if (call.name === 'get_my_application') {
          if (!run.getApplications) result = { available: false, reason: 'Not available: the user is not a signed-in parent on a centre page.' };
          else {
            apps = await before(run.getApplications(), state.deadline);
            result = apps.length ? { available: true, applications: apps } : { available: false, reason: 'No application at this centre.' };
          }
        } else result = { error: `Unknown tool ${call.name}` };
      }
      used++;
      toolCallNames.push(call.name);
      // LangChain sends this to Gemini as functionResponse.response = { result: <this string> }
      messages.push(new ToolMessage({ tool_call_id: call.id ?? call.name, name: call.name, content: JSON.stringify(result) }));
    }
  } catch (err) {
    return { ...update(), ...failed(err) };
  }
  return update();
}

// ---------------- check ----------------

/** runAskAgent's nudge message, word for word (a unit test compares it with server/askAgent.ts). */
export const NUDGE_TEXT =
  'Those passages may use different words. Call search_documents once more with other words for the same question, then answer or reply {"noInformation": true}.';

/**
 * Reads Gemini's final JSON with the live parseModelAnswer, then the live finaliseAnswer: every quote
 * verbatim in a retrieved passage, off-topic sentences dropped, no wait claims, the fromApplication
 * rule. An unreadable answer goes to fallback, exactly as runAskAgent throws into askFallback.
 *
 * The nudge, the same condition as runAskAgent: "no information" after exactly one search, under the
 * tool cap, not yet nudged, and not a position / wait / availability question -> one user message
 * asking for another search with other words, and back to the agent instead of finishing.
 */
export async function check(state: AskGraphState): Promise<AskGraphUpdate> {
  const last = state.messages.at(-1);
  const text = AIMessage.isInstance(last) ? last.text : undefined;
  const parsed = parseModelAnswer(text);
  askDebug(`model ${state.modelUsed} answer:`, parsed === null ? `unparseable: ${short(text ?? '', 300)}` : parsed.length ? '' : 'noInformation');
  for (const ms of parsed ?? []) askDebug(`  sentence: ${short(ms.text)} · sources ${JSON.stringify(ms.sources ?? [])}`);
  // A tool call on the tools-NONE turn (the r9 case) is logged as "tool limit", as runAskAgent does
  const toolCallPastCap = state.toolCalls >= MAX_TOOL_CALLS && AIMessage.isInstance(last) && (last.tool_calls?.length ?? 0) > 0;
  if (parsed === null) return { fallbackReason: 'error', fallbackKind: toolCallPastCap ? 'tool limit' : 'unreadable answer' };
  const q = state.question;
  const searches = state.toolCallNames.filter((n) => n === 'search_documents').length;
  if (!parsed.length && !state.nudged && searches === 1 && state.toolCalls < MAX_TOOL_CALLS && !POSITION_Q.test(q) && !WHEN_Q.test(q) && !AVAILABILITY_Q.test(q)) {
    askDebug('nudge: asking for a second search with other words');
    return { nudged: true, messages: [new HumanMessage(NUDGE_TEXT)] };
  }
  const passages = new Map<string, AskPassage>(Object.entries(state.passages));
  const { answer, citations } = finaliseAnswer(q, parsed, passages, state.apps);
  return {
    result: {
      answer,
      citations,
      toolsUsed: state.toolsUsed,
      retrievalMode: state.retrievalMode,
      aiMode: 'gemini',
      modelUsed: state.modelUsed,
      ...(state.retrievalMode === 'keyword' ? { notice: state.notice ?? BASIC_SEARCH_NOTICE_FOR_GRAPH } : {}),
    },
  };
}

// ---------------- fallback ----------------

/** The live askFallback with what was already found, exactly as runAskAgent's catch block calls it. */
export async function fallback(state: AskGraphState, config: LangGraphRunnableConfig): Promise<AskGraphUpdate> {
  const passages = Object.values(state.passages);
  const known = passages.length
    ? { passages, mode: state.retrievalMode, notice: state.notice, apps: state.apps }
    : state.apps
    ? { passages: [], mode: state.retrievalMode, apps: state.apps }
    : undefined;
  const reason = state.fallbackReason ?? 'error';
  const kind = state.fallbackKind ?? reason;
  logAskFallback(reason, kind);
  recordFallback({ feature: 'ask', flow: 'langgraph', step: null, ...askCauseAndModel(kind) });
  const result = await askFallback(contextOf(state, runOf(config)), reason, known);
  return { result: { ...result, toolsUsed: [...new Set([...state.toolsUsed, ...result.toolsUsed])] } };
}

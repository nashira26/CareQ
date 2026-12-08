/**
 * The graph's nodes. Each one is a thin shell around the live functions in server/askAgent.ts:
 * the graph decides the ORDER of steps, the existing code decides what each step does.
 */
import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import { AIMessage, SystemMessage, ToolMessage, type ToolCall } from '@langchain/core/messages';
import {
  AskContext,
  AskPassage,
  BASIC_SEARCH_NOTICE_FOR_GRAPH,
  MAX_TOOL_CALLS,
  SYSTEM_INSTRUCTION,
  TOOL_DECLARATIONS,
  answerQueueQuestion,
  askFallback,
  finaliseAnswer,
  parseModelAnswer,
  passageForModel,
  retrieveForAsk,
} from './live';
import { ASK_TURN_TIMEOUT_MS } from '../../../server/geminiModels';
import type { AskGraphState, AskGraphUpdate, AskRun } from './state';

/** The run config the server set for this question (centre, retriever, application lookup, model). */
export const runOf = (config: LangGraphRunnableConfig): AskRun => config.configurable?.run as AskRun;

/** The same AskContext runAskAgent receives, built from the run config (never from the model). */
const contextOf = (state: AskGraphState, run: AskRun): AskContext => ({
  question: state.question,
  centreId: run.centreId,
  deps: run.deps,
  getApplications: run.getApplications,
});

class GraphTimeout extends Error {}
/** Same rule as runAskAgent's withDeadline: give up when the 15 s budget is spent. */
const beforeDeadline = <T>(p: Promise<T>, deadline: number): Promise<T> => {
  const ms = deadline - Date.now();
  if (ms <= 0) return Promise.reject(new GraphTimeout('Ask CareQ ran out of time'));
  let t: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => (t = setTimeout(() => reject(new GraphTimeout('Ask CareQ ran out of time')), ms)))]).finally(() => clearTimeout(t));
};
const reasonOf = (err: unknown): 'timeout' | 'error' =>
  err instanceof GraphTimeout || (err as Error)?.name === 'AbortError' || (err as Error)?.name === 'TimeoutError' || /timed? ?out|aborted/i.test((err as Error)?.message ?? '') ? 'timeout' : 'error';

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

/**
 * One Gemini turn. Gemini decides: call search_documents, call get_my_application, or answer.
 * Same settings as runAskAgent: the same system prompt, temperature 0, low thinking (set on the
 * model), tools AUTO until 2 tool calls are used, then NONE (it must answer). Each turn is cut off
 * at 5 s or at the 15 s deadline, whichever is sooner.
 */
export async function agent(state: AskGraphState, config: LangGraphRunnableConfig): Promise<AskGraphUpdate> {
  const run = runOf(config);
  const noMoreTools = state.toolCalls >= MAX_TOOL_CALLS;
  const remaining = state.deadline - Date.now();
  if (remaining <= 0) return { fallbackReason: 'timeout' };
  try {
    const llm = run.model.bindTools(TOOLS, { tool_choice: noMoreTools ? 'none' : 'auto' });
    // The 5 s turn limit is enforced by racing our own timer: @langchain/google-genai 2.3.8 accepts an
    // abort signal but does not stop the request with it (a 300 ms signal let a call run 35.7 s).
    const reply = await beforeDeadline(
      llm.invoke([new SystemMessage(SYSTEM_INSTRUCTION), ...state.messages], { signal: AbortSignal.timeout(Math.min(ASK_TURN_TIMEOUT_MS, remaining)) }),
      Math.min(Date.now() + ASK_TURN_TIMEOUT_MS, state.deadline)
    );
    return { messages: [reply], modelUsed: run.modelName };
  } catch (err) {
    return { fallbackReason: reasonOf(err) };
  }
}

/** The model's tool calls on its last turn; ignored once the cap is reached (as runAskAgent does). */
export const pendingCalls = (state: AskGraphState): ToolCall[] => {
  const last = state.messages.at(-1);
  if (!(last instanceof AIMessage) || state.toolCalls >= MAX_TOOL_CALLS) return [];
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
      toolsUsed.push(call.name);
      let result: object;
      if (used >= MAX_TOOL_CALLS) result = { error: 'Tool limit reached; answer now.' };
      else if (call.name === 'search_documents') {
        const query = typeof call.args?.query === 'string' && call.args.query.trim() ? call.args.query.slice(0, 300) : state.question;
        const r = await beforeDeadline(retrieveForAsk(query, run.centreId, run.deps), state.deadline);
        if (mode === 'none' || r.mode === 'keyword') mode = r.mode;
        notice = notice ?? r.notice;
        for (const p of r.passages) passages[p.chunkId] = p;
        result = r.passages.length ? { passages: r.passages.map(passageForModel) } : { passages: [], note: 'No relevant passages found.' };
      } else if (call.name === 'get_my_application') {
        if (!run.getApplications) result = { available: false, reason: 'Not available: the user is not a signed-in parent on a centre page.' };
        else {
          apps = await beforeDeadline(run.getApplications(), state.deadline);
          result = apps.length ? { available: true, applications: apps } : { available: false, reason: 'No application at this centre.' };
        }
      } else result = { error: `Unknown tool ${call.name}` };
      used++;
      toolCallNames.push(call.name);
      // LangChain sends this to Gemini as functionResponse.response = { result: <this string> }
      messages.push(new ToolMessage({ tool_call_id: call.id ?? call.name, name: call.name, content: JSON.stringify(result) }));
    }
  } catch (err) {
    return { ...update(), fallbackReason: reasonOf(err) };
  }
  return update();
}

// ---------------- check ----------------

/**
 * Reads Gemini's final JSON with the live parseModelAnswer, then the live finaliseAnswer: every quote
 * verbatim in a retrieved passage, off-topic sentences dropped, no wait claims, the fromApplication
 * rule. An unreadable answer goes to fallback, exactly as runAskAgent throws into askFallback.
 */
export async function check(state: AskGraphState): Promise<AskGraphUpdate> {
  const last = state.messages.at(-1);
  const parsed = parseModelAnswer(last instanceof AIMessage ? last.text : undefined);
  if (parsed === null) return { fallbackReason: 'error' };
  const passages = new Map<string, AskPassage>(Object.entries(state.passages));
  const { answer, citations } = finaliseAnswer(state.question, parsed, passages, state.apps);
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
  const result = await askFallback(contextOf(state, runOf(config)), state.fallbackReason ?? 'error', known);
  return { result: { ...result, toolsUsed: [...new Set([...state.toolsUsed, ...result.toolsUsed])] } };
}

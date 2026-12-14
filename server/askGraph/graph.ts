/**
 * Ask CareQ as a LangGraph graph (ASK_AGENT=langgraph; the default is the hand-built loop, see server/askWiring.ts):
 *
 *   START -> classify --(result: refusal or own application)--> END
 *                     \--(null)--> agent --(tool calls, under the cap of 2)--> tools --> agent
 *                                        \--(answer text)--> check --(answer)--> END
 *                                        \--(timeout / error)--> fallback --> END
 *                         check --("no information" after 1 search: the nudge, once)--> agent
 *                         check --(unreadable answer)--> fallback
 *
 * The backup model lives inside the agent node (a retry of the same turn), as in createAskModel.
 */
import { END, START, StateGraph } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { ASK_DEADLINE_MS, type AskResult } from './shared';
import { agent, check, classify, fallback, pendingCalls, tools } from './nodes';
import { AskState, type AskGraphState, type AskRun } from './state';

// LangSmith tracing stays off whatever the environment says: questions and passages go to Gemini only.
// LangChain turns tracing on only when one of these is exactly "true" (@langchain/core utils/callbacks).
export const TRACING_ENV_VARS = ['LANGSMITH_TRACING_V2', 'LANGCHAIN_TRACING_V2', 'LANGSMITH_TRACING', 'LANGCHAIN_TRACING'] as const;
for (const name of TRACING_ENV_VARS) process.env[name] = 'false';

/** After classify: a rule already answered (refusal or the parent's own application), or go on. */
const afterClassify = (s: AskGraphState) => (s.result ? END : 'agent');

/** After an agent turn: Gemini failed -> fallback; it asked for tools (under the cap) -> tools; else it answered -> check. */
const afterAgent = (s: AskGraphState) => (s.fallbackReason ? 'fallback' : pendingCalls(s).length ? 'tools' : 'check');

/** After tools: a tool timed out -> fallback; otherwise back to Gemini, which may search again or answer. */
const afterTools = (s: AskGraphState) => (s.fallbackReason ? 'fallback' : 'agent');

/** After check: done; an unreadable answer -> fallback; the nudge -> one more agent turn. */
const afterCheck = (s: AskGraphState) => (s.result ? END : s.fallbackReason ? 'fallback' : 'agent');

export const askGraph = new StateGraph(AskState)
  .addNode('classify', classify)
  .addNode('agent', agent)
  .addNode('tools', tools)
  .addNode('check', check)
  .addNode('fallback', fallback)
  .addEdge(START, 'classify')
  .addConditionalEdges('classify', afterClassify, ['agent', END])
  .addConditionalEdges('agent', afterAgent, ['tools', 'check', 'fallback'])
  .addConditionalEdges('tools', afterTools, ['agent', 'fallback'])
  .addConditionalEdges('check', afterCheck, ['agent', 'fallback', END])
  .addEdge('fallback', END)
  .compile();

/** One question through the graph; the same first message and 15 s budget as runAskAgent. */
export async function runAskGraph(question: string, run: AskRun, onStep?: (node: string, update: unknown) => void, deadlineMs = ASK_DEADLINE_MS): Promise<AskResult> {
  const q = question.trim().slice(0, 500);
  const input = {
    question: q,
    deadline: Date.now() + deadlineMs,
    messages: [new HumanMessage(`${run.centreId ? 'The user is on a centre page; search_documents covers that centre.' : 'The user is not on a centre page.'}\n\nQuestion: ${q}`)],
  };
  // At most: classify + 4 agent turns + 2 tools + 2 checks + fallback = 10 steps
  const config = { configurable: { run }, recursionLimit: 16 };
  let final: AskGraphState | undefined;
  for await (const [mode, chunk] of await askGraph.stream(input, { ...config, streamMode: ['updates', 'values'] })) {
    if (mode === 'updates') for (const [node, update] of Object.entries(chunk as Record<string, unknown>)) onStep?.(node, update);
    else final = chunk as AskGraphState;
  }
  if (!final?.result) throw new Error('graph ended without a result');
  return final.result;
}

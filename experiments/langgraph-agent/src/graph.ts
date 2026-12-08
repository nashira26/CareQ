/**
 * Ask CareQ as a LangGraph graph (experiment, not deployed):
 *
 *   START -> classify --(result: refusal or own application)--> END
 *                     \--(null)--> agent --(tool calls, under the cap of 2)--> tools --> agent
 *                                        \--(answer text)--> check --> END
 *                                        \--(timeout / error)--> fallback --> END
 *                         check --(unreadable answer)--> fallback
 *
 * Skeleton: no nudge (second search after "no information") and no backup model yet; both come next.
 */
import { END, START, StateGraph } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { ASK_DEADLINE_MS, type AskResult } from './live';
import { agent, check, classify, fallback, pendingCalls, tools } from './nodes';
import { AskState, type AskGraphState, type AskRun } from './state';

/** After classify: a rule already answered (refusal or the parent's own application), or go on. */
const afterClassify = (s: AskGraphState) => (s.result ? END : 'agent');

/** After an agent turn: Gemini failed -> fallback; it asked for tools (under the cap) -> tools; else it answered -> check. */
const afterAgent = (s: AskGraphState) => (s.fallbackReason ? 'fallback' : pendingCalls(s).length ? 'tools' : 'check');

/** After tools: a tool timed out -> fallback; otherwise back to Gemini, which may search again or answer. */
const afterTools = (s: AskGraphState) => (s.fallbackReason ? 'fallback' : 'agent');

/** After check: an unreadable answer -> fallback (as runAskAgent throws into askFallback); else done. */
const afterCheck = (s: AskGraphState) => (s.fallbackReason ? 'fallback' : END);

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
  .addConditionalEdges('check', afterCheck, ['fallback', END])
  .addEdge('fallback', END)
  .compile();

/** One question through the graph; the same first message and 15 s budget as runAskAgent. */
export async function runAskGraph(question: string, run: AskRun, onStep?: (node: string, update: unknown) => void): Promise<AskResult> {
  const q = question.trim().slice(0, 500);
  const input = {
    question: q,
    deadline: Date.now() + ASK_DEADLINE_MS,
    messages: [new HumanMessage(`${run.centreId ? 'The user is on a centre page; search_documents covers that centre.' : 'The user is not on a centre page.'}\n\nQuestion: ${q}`)],
  };
  // recursionLimit: classify + 3 agent turns + 2 tools + check + fallback is 8 steps at most
  const config = { configurable: { run }, recursionLimit: 12 };
  let final: AskGraphState | undefined;
  for await (const [mode, chunk] of await askGraph.stream(input, { ...config, streamMode: ['updates', 'values'] })) {
    if (mode === 'updates') for (const [node, update] of Object.entries(chunk as Record<string, unknown>)) onStep?.(node, update);
    else final = chunk as AskGraphState;
  }
  if (!final?.result) throw new Error('graph ended without a result');
  return final.result;
}

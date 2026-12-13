/**
 * The LangGraph agent with the live settings, in the shape /api/ask-careq and scripts/askDirect.ts use
 * (question, centreId, getApplications) -> AskResult. A fresh model pair per question, as the route.
 */
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ASK_TURN_TIMEOUT_MS, GEMINI_FALLBACK_TIMEOUT_MS, modelsFor } from '../geminiModels';
import type { AppFact, AskResult } from '../askAgent';
import type { RetrieverDeps } from '../retrieval';
import { runAskGraph } from './graph';
import type { AskRun, ChatLike } from './state';

/**
 * The LangChain chat model with the live settings: temperature 0, low thinking, no hidden retries.
 * Without an API key the constructor throws; the model then fails on its first call instead, so the
 * question gets the no-AI fallback (as with runAskAgent), not a server error.
 */
export const chatModel = (model: string): ChatLike => {
  try {
    return new ChatGoogleGenerativeAI({ model, apiKey: process.env.GEMINI_API_KEY, temperature: 0, maxRetries: 0, thinkingConfig: { thinkingLevel: 'LOW' } as any }) as unknown as ChatLike;
  } catch (err) {
    return { bindTools: () => ({ invoke: () => Promise.reject(err) }) };
  }
};

/** The run config for one question: models from modelsFor('ask-careq'), the live per-turn limits. */
export function askRun(deps: RetrieverDeps, centreId: string | undefined, getApplications: (() => Promise<AppFact[]>) | undefined, makeChat = chatModel): AskRun {
  const { primary, backup } = modelsFor('ask-careq');
  return {
    centreId,
    deps,
    getApplications,
    models: {
      primary: { name: primary, chat: makeChat(primary), timeoutMs: ASK_TURN_TIMEOUT_MS },
      backup: { name: backup, chat: makeChat(backup), timeoutMs: GEMINI_FALLBACK_TIMEOUT_MS },
    },
  };
}

export const graphAgent =
  (deps: RetrieverDeps, makeChat = chatModel) =>
  (question: string, centreId: string | undefined, getApplications: (() => Promise<AppFact[]>) | undefined): Promise<AskResult> =>
    runAskGraph(question, askRun(deps, centreId, getApplications, makeChat));

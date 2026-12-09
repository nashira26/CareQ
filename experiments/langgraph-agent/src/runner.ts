/**
 * The LangGraph agent with the live settings, in the shape scripts/askDirect.ts expects
 * (question, centreId, getApplications) -> AskResult. A fresh model pair per question, as the route.
 */
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ASK_TURN_TIMEOUT_MS, GEMINI_FALLBACK_TIMEOUT_MS, modelsFor } from '../../../server/geminiModels';
import type { AppFact, AskResult } from '../../../server/askAgent';
import type { RetrieverDeps } from '../../../server/retrieval';
import { runAskGraph } from './graph';
import type { AskRun, ChatLike } from './state';

/** The LangChain chat model with the live settings: temperature 0, low thinking, no hidden retries. */
export const chatModel = (model: string): ChatLike =>
  new ChatGoogleGenerativeAI({ model, apiKey: process.env.GEMINI_API_KEY, temperature: 0, maxRetries: 0, thinkingConfig: { thinkingLevel: 'LOW' } as any }) as unknown as ChatLike;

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

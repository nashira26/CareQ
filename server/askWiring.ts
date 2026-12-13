/**
 * What /api/ask-careq gives runAskAgent: the retriever, the parent's own applications, and the model
 * call (first model, then the backup once). Shared by server.ts and the offline evals, so an eval that
 * calls an agent directly gets the same inputs as the live route. Moved unchanged from server.ts.
 */
import fs from 'fs';
import type { Db } from 'mongodb';
import { ApiError } from '@google/genai';
import { MongoRepo } from './db';
import { runAskAgent, withAskModel, type AppFact, type AskModelCall, type AskResult } from './askAgent';
import {
  MemoryQueryStore,
  MongoQueryStore,
  QueryEmbedder,
  RetrieverDeps,
  StoredChunk,
  UPLOADED_CHUNKS,
  memoryChunkSource,
  mongoChunkSource,
  withUploads,
} from './retrieval';
import { ASK_TURN_TIMEOUT_MS, CallModel, GEMINI_FALLBACK_TIMEOUT_MS, isRetryable, modelsFor } from './geminiModels';
import { graphAgent } from './askGraph/runner';

/**
 * The retriever: MongoDB (published index in policyDb, a centre's own uploads in db) or, without
 * MongoDB, the local index file written by npm run build:index.
 */
export function buildRetrieverDeps(db: Db | null, mongoPolicyDb: Db | null, embed: QueryEmbedder | undefined, file: string): RetrieverDeps {
  let deps: RetrieverDeps;
  if (db) {
    // Published index and query cache from MONGODB_POLICY_DB; a centre's own uploads live in MONGODB_DB
    const policyDb = mongoPolicyDb ?? db;
    const source = policyDb === db ? mongoChunkSource(db) : withUploads(mongoChunkSource(policyDb), mongoChunkSource(db, undefined, UPLOADED_CHUNKS));
    deps = { source, embed, queryStore: new MongoQueryStore(policyDb, policyDb !== db), log: console.warn };
  } else {
    // Local mode (or MongoDB not connected yet): the index file written by npm run build:index, if present
    let chunks: StoredChunk[] = [];
    try {
      if (fs.existsSync(file)) chunks = JSON.parse(fs.readFileSync(file, 'utf8')).chunks ?? [];
    } catch (e) {
      console.warn('[ask-careq] could not read data/index/policyChunks.json:', (e as Error).message);
    }
    deps = { source: memoryChunkSource(chunks), embed, queryStore: new MemoryQueryStore(), log: console.warn };
  }
  return deps;
}

/** get_my_application: a signed-in parent's own applications at this centre (never drafts), from MongoDB. */
export const parentApplicationsLookup =
  (db: Db, accountId: string, centreId: string) =>
  async (): Promise<AppFact[]> => {
    const repo = new MongoRepo(db);
    const [apps, centre] = await Promise.all([repo.listApplications({ parentAccountId: accountId, centreId }), repo.getCentre(centreId)]);
    return apps
      .filter((a) => a.status !== 'Draft')
      .map((a) => ({
        childName: a.childName,
        centreName: centre?.name ?? 'the centre',
        status: a.status,
        position: typeof a.waitlistPosition === 'number' && a.waitlistPosition > 0 ? a.waitlistPosition : null,
        reportedBy: a.waitlistReportedBy ?? null,
        reportedDate: a.waitlistReportedDate ?? null,
        estimate: a.waitlistEstimate ?? null,
        // Demo centres (real or fictional) are simulated; a self-registered centre's data is not
        simulated: !centre?.registration,
      }));
  };

/** One model pair per request: the endpoint's first model, and its backup from then on if that fails. */
export function createAskModel(primary: string, backup: string, callModel: CallModel): AskModelCall {
  let current = primary;
  const askModel: AskModelCall = async (params, deadline) => {
    const remaining = () => deadline - Date.now();
    try {
      const timeout = Math.min(current === primary ? ASK_TURN_TIMEOUT_MS : GEMINI_FALLBACK_TIMEOUT_MS, remaining());
      return { response: await callModel('ask-careq', current, params, timeout), modelUsed: current };
    } catch (err) {
      if (current !== primary || primary === backup || !isRetryable(err) || remaining() < 2000) throw withAskModel(err, current);
      console.warn(`[gemini] ask-careq: ${primary} failed (${err instanceof ApiError ? `HTTP ${err.status}` : 'timeout'}); retrying with ${backup}`);
      current = backup;
      // A search already returned passages: the backup answers from them (no new search), so it fits in the time left
      const hasPassages = params.contents.some((c) => c.parts?.some((p) => ((p.functionResponse?.response as any)?.result?.passages?.length ?? 0) > 0));
      const retry = hasPassages ? { ...params, config: { ...params.config, toolConfig: { functionCallingConfig: { mode: 'NONE' as any } } } } : params;
      const model = current;
      const response = await callModel('ask-careq', model, retry, Math.min(GEMINI_FALLBACK_TIMEOUT_MS, remaining())).catch((e) => { throw withAskModel(e, model); });
      return { response, modelUsed: model };
    }
  };
  return askModel;
}

/**
 * Which orchestrator runs Ask CareQ: ASK_AGENT=langgraph (default, server/askGraph/) or custom (the
 * hand-built loop, runAskAgent). Both share the retrieval, rule checks, quote check and fallback.
 * An unknown value is logged and ignored, so a typo can't stop the server.
 */
export type AskAgentName = 'langgraph' | 'custom';
export function askAgentName(value = process.env.ASK_AGENT): AskAgentName {
  const v = value?.trim().toLowerCase();
  if (!v || v === 'langgraph') return 'langgraph';
  if (v === 'custom') return 'custom';
  console.warn(`[ask-careq] unknown ASK_AGENT="${value}"; using langgraph (valid: langgraph, custom)`);
  return 'langgraph';
}

/** One question to one agent; getApplications is built by the caller (only for a signed-in parent on a centre page). */
export type AskOnce = (question: string, centreId: string | undefined, getApplications: (() => Promise<AppFact[]>) | undefined) => Promise<AskResult>;

/** The chosen orchestrator, called the same way by /api/ask-careq and the evals. A fresh model pair per question. */
export function askOnce(name: AskAgentName, deps: RetrieverDeps, callModel: CallModel): AskOnce {
  if (name === 'langgraph') return graphAgent(deps);
  return (question, centreId, getApplications) => {
    const { primary, backup } = modelsFor('ask-careq');
    return runAskAgent({ question: question.trim().slice(0, 500), centreId, deps, getApplications }, createAskModel(primary, backup, callModel));
  };
}

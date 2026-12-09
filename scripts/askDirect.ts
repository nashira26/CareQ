/**
 * Ask CareQ called in-process, without HTTP, for a fair comparison (npm run eval:ask -- --direct=…).
 * Both versions get exactly what /api/ask-careq gives runAskAgent: the same retriever
 * (buildRetrieverDeps), the same parent lookup (parentApplicationsLookup), the same models
 * (modelsFor('ask-careq')), the same 15 s budget, and no answer cache (the cache lives in the route).
 *
 *   current   -> runAskAgent + createAskModel (main model, backup once), as the live route
 *   langgraph -> experiments/langgraph-agent (needs `npm install` in that folder; loaded only when asked for)
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MongoClient, type Db } from 'mongodb';
import { GoogleGenAI } from '@google/genai';
import { appDbName, policyDbName } from '../server/dbNames';
import { MongoRepo } from '../server/db';
import { geminiQueryEmbedder, type RetrieverDeps } from '../server/retrieval';
import { buildRetrieverDeps, createAskModel, parentApplicationsLookup } from '../server/askWiring';
import { CallModel, createCallModel, modelsFor } from '../server/geminiModels';
import { runAskAgent, type AppFact, type AskResult } from '../server/askAgent';

const ROOT = path.resolve(import.meta.dirname, '..');

export type AgentName = 'current' | 'langgraph';
/** One question to one agent; getApplications is built by the caller, the same for both agents. */
export type AskOnce = (question: string, centreId: string | undefined, getApplications: (() => Promise<AppFact[]>) | undefined) => Promise<AskResult>;

export interface DirectConnection {
  client: MongoClient;
  db: Db;
  deps: RetrieverDeps;
  ai: GoogleGenAI;
}

/** MongoDB (app + policy databases, as the server picks them) and the Gemini query embedder. */
export async function connectDirect(): Promise<DirectConnection> {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  const db = client.db(appDbName());
  const policyName = policyDbName();
  const policyDb = policyName && policyName !== appDbName() ? client.db(policyName) : db;
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const deps = buildRetrieverDeps(db, policyDb, geminiQueryEmbedder(ai), path.join(ROOT, 'data', 'index', 'policyChunks.json'));
  return { client, db, deps, ai };
}

/** get_my_application for a signed-in parent (by email) on a centre page; undefined for anonymous, as in the route. */
export async function applicationsFor(db: Db, centreId: string | undefined, parentEmail: string | undefined) {
  if (!parentEmail || !centreId) return undefined;
  const account = await new MongoRepo(db).findAccountByEmail(parentEmail);
  if (!account || account.role !== 'parent') throw new Error(`no parent account ${parentEmail}`);
  return parentApplicationsLookup(db, account.id, centreId);
}

/** The live agent, called exactly as /api/ask-careq calls it (a fresh model pair per question). */
export const currentAgent =
  (deps: RetrieverDeps, callModel: CallModel): AskOnce =>
  (question, centreId, getApplications) => {
    const { primary, backup } = modelsFor('ask-careq');
    return runAskAgent({ question: question.trim().slice(0, 500), centreId, deps, getApplications }, createAskModel(primary, backup, callModel));
  };

/** Both agents for one connection. The LangGraph one is imported only when asked for. */
export async function agentsFor(conn: DirectConnection, names: AgentName[]): Promise<Partial<Record<AgentName, AskOnce>>> {
  const agents: Partial<Record<AgentName, AskOnce>> = {};
  if (names.includes('current')) agents.current = currentAgent(conn.deps, createCallModel(conn.ai));
  if (names.includes('langgraph')) {
    // A variable path: the root type check (which excludes experiments/) doesn't follow it
    const file = pathToFileURL(path.join(ROOT, 'experiments', 'langgraph-agent', 'src', 'runner.ts')).href;
    const { graphAgent } = (await import(file)) as { graphAgent: (deps: RetrieverDeps) => AskOnce };
    agents.langgraph = graphAgent(conn.deps);
  }
  return agents;
}

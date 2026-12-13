/**
 * Ask CareQ called in-process, without HTTP, for a fair comparison (npm run eval:ask -- --direct=…).
 * Both versions get exactly what /api/ask-careq gives them (server/askWiring.askOnce): the same
 * retriever (buildRetrieverDeps), the same parent lookup (parentApplicationsLookup), the same models
 * (modelsFor('ask-careq')), the same 15 s budget, and no answer cache (the cache lives in the route).
 *
 *   current   -> the hand-built loop, as the route with ASK_AGENT=custom
 *   langgraph -> server/askGraph/, as the route with ASK_AGENT=langgraph (the default)
 */
import path from 'node:path';
import { MongoClient, type Db } from 'mongodb';
import { GoogleGenAI } from '@google/genai';
import { appDbName, policyDbName } from '../server/dbNames';
import { MongoRepo } from '../server/db';
import { geminiQueryEmbedder, type RetrieverDeps } from '../server/retrieval';
import { askOnce, buildRetrieverDeps, parentApplicationsLookup, type AskOnce } from '../server/askWiring';
import { CallModel, createCallModel } from '../server/geminiModels';

const ROOT = path.resolve(import.meta.dirname, '..');

export type AgentName = 'current' | 'langgraph';
export type { AskOnce };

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

/** The hand-built loop, called exactly as /api/ask-careq calls it with ASK_AGENT=custom. */
export const currentAgent = (deps: RetrieverDeps, callModel: CallModel): AskOnce => askOnce('custom', deps, callModel);

/** Both agents for one connection. */
export async function agentsFor(conn: DirectConnection, names: AgentName[]): Promise<Partial<Record<AgentName, AskOnce>>> {
  const agents: Partial<Record<AgentName, AskOnce>> = {};
  if (names.includes('current')) agents.current = currentAgent(conn.deps, createCallModel(conn.ai));
  if (names.includes('langgraph')) agents.langgraph = askOnce('langgraph', conn.deps, createCallModel(conn.ai));
  return agents;
}

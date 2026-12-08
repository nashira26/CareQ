/**
 * The inputs /api/ask-careq gives the agent, built the same way for the experiment and the eval:
 * retriever (server/askWiring.buildRetrieverDeps), the parent's application lookup
 * (parentApplicationsLookup), the ask-careq models (server/geminiModels.modelsFor).
 */
import path from 'node:path';
import { MongoClient } from 'mongodb';
import { GoogleGenAI } from '@google/genai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { appDbName, policyDbName } from '../../../server/dbNames';
import { geminiQueryEmbedder } from '../../../server/retrieval';
import { MongoRepo } from '../../../server/db';
import { buildRetrieverDeps, parentApplicationsLookup } from '../../../server/askWiring';
import { modelsFor } from '../../../server/geminiModels';
import type { AskRun } from './state';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

export async function connect() {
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

/** The LangChain chat model with the live settings: temperature 0, low thinking, no hidden retries. */
export const chatModel = (model: string) =>
  new ChatGoogleGenerativeAI({ model, apiKey: process.env.GEMINI_API_KEY, temperature: 0, maxRetries: 0, thinkingConfig: { thinkingLevel: 'LOW' } as any });

/** The run config for one question: as an anonymous user, or as a signed-in parent (by email). */
export async function askRun(conn: Awaited<ReturnType<typeof connect>>, centreId: string | undefined, parentEmail?: string): Promise<AskRun> {
  let getApplications: AskRun['getApplications'];
  if (parentEmail && centreId) {
    const account = await new MongoRepo(conn.db).findAccountByEmail(parentEmail);
    if (!account || account.role !== 'parent') throw new Error(`no parent account ${parentEmail}`);
    getApplications = parentApplicationsLookup(conn.db, account.id, centreId);
  }
  const { primary } = modelsFor('ask-careq');
  return { centreId, deps: conn.deps, getApplications, model: chatModel(primary), modelName: primary };
}

/**
 * One-off: save summaries of the latest runs already in eval/ to evalSummaries, so the maintainer tools
 * have eval history from before summaries were saved automatically (server/evalBackfill.ts).
 *
 *   npm run backfill:eval-summaries              # saves to MONGODB_DB (careq_local locally)
 *   npm run backfill:eval-summaries -- --dry-run # prints what it would save, writes nothing
 *
 * No Gemini calls. A run already saved (same kind and runId) is skipped, so running it again adds nothing.
 * Refuses to write when MONGODB_DB is the policy database (MONGODB_POLICY_DB), i.e. the live demo's.
 */
import 'dotenv/config';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import { appDbName, policyDbName } from '../server/dbNames';
import { EVAL_SUMMARIES } from '../server/evalSummaries';
import { latestSavedSummaries } from '../server/evalBackfill';

const EVAL = path.resolve(import.meta.dirname, '..', 'eval');
const dryRun = process.argv.includes('--dry-run');

const { items, skipped } = latestSavedSummaries(EVAL);
for (const s of skipped) console.log(`skipped: ${s}`);
for (const { summary: s, from } of items)
  console.log(`${s.kind.padEnd(12)} ${s.at.toISOString()}  from eval/${from}  metrics: ${Object.keys(s.metrics).length}  answeredBy: ${JSON.stringify(s.answeredBy)}`);

if (dryRun) {
  console.log('(--dry-run: nothing written)');
  process.exit(0);
}

const uri = process.env.MONGODB_URI?.trim();
const dbName = appDbName();
if (!uri || !dbName) {
  console.error('not saved: MONGODB_URI and MONGODB_DB must be set');
  process.exit(1);
}
if (dbName === policyDbName()) {
  console.error(`not saved: MONGODB_DB (${dbName}) is also the policy database; run this where MONGODB_DB is your own (careq_local)`);
  process.exit(1);
}

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, appName: 'careq-eval-backfill' });
try {
  await client.connect();
  const col = client.db(dbName).collection(EVAL_SUMMARIES);
  for (const { summary } of items) {
    if (await col.findOne({ kind: summary.kind, runId: summary.runId }, { projection: { _id: 1 } })) {
      console.log(`${summary.kind}: already saved (runId ${summary.runId}), skipped`);
      continue;
    }
    await col.insertOne({ ...summary });
    console.log(`${summary.kind}: saved to ${dbName}.${EVAL_SUMMARIES}`);
  }
} catch (err) {
  console.error(`not saved: ${(err as Error)?.name || 'error'}`);
  process.exitCode = 1;
} finally {
  await client.close();
}

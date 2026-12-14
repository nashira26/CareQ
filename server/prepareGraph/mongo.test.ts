/**
 * The Prepare graph's MongoDB checkpointer against a real cluster, in a separate database
 * (careq_prepare_test), dropped at the end. Runs only with PREPARE_MONGO_TEST=1, so a normal npm test
 * never connects to MongoDB:
 *
 *   PREPARE_MONGO_TEST=1 node --import tsx --test server/prepareGraph/mongo.test.ts
 *
 * Checks: the TTL indexes exist (it doesn't wait for expiry), what is stored has no private data, a new
 * server (new client, saver and graph) resumes a paused run, and deleteThread removes a run.
 */
import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient } from 'mongodb';
import { sanitizePrepareInput } from '../../src/lib/prepareApplication';
import { appDbName, policyDbName } from '../dbNames';
import { buildPrepareGraph, prepareRunState, prepareThreadId, resumePrepare, startPrepare } from './graph';
import { PREPARE_COLLECTIONS, PREPARE_RUN_TTL_SECONDS, createPrepareCheckpointer } from './routes';
import { NOTE_REQUEST, body, fakeGemini, leaks, submitSpy } from './testkit';

const TEST_DB = 'careq_prepare_test';
const enabled = process.env.PREPARE_MONGO_TEST === '1';

/** Stored documents as text, with BSON binaries (serialised checkpoints and writes) decoded. */
function decode(v: unknown): unknown {
  if (v && typeof v === 'object') {
    if ((v as { _bsontype?: string })._bsontype === 'Binary') return Buffer.from((v as { buffer: Uint8Array }).buffer).toString('utf8');
    if (Array.isArray(v)) return v.map(decode);
    if (v instanceof Date) return v.toISOString();
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]));
  }
  return v;
}

test(
  'MongoDB checkpointer: TTL indexes, nothing private stored, resume after a restart, deleteThread',
  { skip: enabled ? false : 'set PREPARE_MONGO_TEST=1 to run against MongoDB (database careq_prepare_test)' },
  async () => {
    const uri = process.env.MONGODB_URI?.trim();
    assert.ok(uri, 'MONGODB_URI is not set');
    // Never the app's or the policy index's database
    assert.notEqual(TEST_DB, appDbName(), `refusing to run: ${TEST_DB} is MONGODB_DB`);
    assert.notEqual(TEST_DB, policyDbName(), `refusing to run: ${TEST_DB} is MONGODB_POLICY_DB`);

    const first = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, appName: 'careq-prepare-test' });
    const second = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, appName: 'careq-prepare-test' });
    let created = false;
    try {
      await first.connect();
      const db = first.db(TEST_DB);
      // The database is dropped at the end: refuse if it holds anything this test didn't create
      const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
      const foreign = existing.filter((n) => !Object.values(PREPARE_COLLECTIONS).includes(n as never));
      assert.deepEqual(foreign, [], `refusing to run: ${TEST_DB} already has other collections`);
      created = true;

      // 1. setup(): the lookup indexes and a TTL index (7 days) on both collections
      const saver = createPrepareCheckpointer(first, TEST_DB);
      assert.deepEqual(await saver.setup(), []);
      for (const name of Object.values(PREPARE_COLLECTIONS)) {
        const ttl = (await db.collection(name).listIndexes().toArray()).find((i) => i.key?.upserted_at === 1);
        assert.equal(ttl?.expireAfterSeconds, PREPARE_RUN_TTL_SECONDS, `${name}: TTL index`);
      }

      // 2. A run pauses; what MongoDB holds has no child details, file names, requirement text or rewrite text
      const before = submitSpy();
      const graph = buildPrepareGraph({ generate: fakeGemini().generate, submit: before.submit }, saver);
      const run = await startPrepare(graph, { applicationId: 'app-mongo', accountId: 'acct-owner', body: body() });
      assert.equal(run.status, 'awaiting approval');
      const notes = run.status === 'awaiting approval' ? [run.result.noteToCentre] : [];
      const input = sanitizePrepareInput(body())!;
      const rewritten = await resumePrepare(graph, 'app-mongo', { action: 'rewrite', by: 'acct-owner' }, { input, note: NOTE_REQUEST });
      if (rewritten.status === 'awaiting approval') notes.push(rewritten.result.noteToCentre);
      const stored = JSON.stringify(
        decode({
          checkpoints: await db.collection(PREPARE_COLLECTIONS.checkpoints).find({}, { projection: { _id: 0 } }).toArray(),
          writes: await db.collection(PREPARE_COLLECTIONS.writes).find({}, { projection: { _id: 0 } }).toArray(),
        })
      );
      assert.ok(stored.includes('app-mongo') && stored.includes('upserted_at'), 'the run is stored, with timestamps (sanity check)');
      assert.deepEqual(leaks(stored, notes), []);

      // 3. A restart: a new client, saver and graph continue the paused run
      await second.connect();
      const after = submitSpy();
      const restarted = buildPrepareGraph({ generate: fakeGemini().generate, submit: after.submit }, createPrepareCheckpointer(second, TEST_DB));
      assert.equal(await prepareRunState(restarted, 'app-mongo'), 'awaiting approval');
      assert.equal((await resumePrepare(restarted, 'app-mongo', { action: 'approve', by: 'acct-owner' })).status, 'submitted');
      assert.equal(before.calls.length, 0);
      assert.equal(after.calls.length, 1);

      // 4. deleteThread removes every document of the run, in both collections
      const thread = prepareThreadId('app-mongo');
      await saver.deleteThread(thread);
      for (const name of Object.values(PREPARE_COLLECTIONS)) {
        assert.equal(await db.collection(name).countDocuments({ thread_id: thread }), 0, name);
      }
      assert.equal(await prepareRunState(restarted, 'app-mongo'), 'none');
    } finally {
      if (created) await first.db(TEST_DB).dropDatabase();
      await Promise.allSettled([first.close(), second.close()]);
    }
  }
);

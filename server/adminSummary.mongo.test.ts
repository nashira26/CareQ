/**
 * The maintainer summaries' MongoDB reads against a real cluster, in a separate database
 * (careq_maintainer_test), dropped at the end. Runs only with MAINTAINER_MONGO_TEST=1, so a normal
 * npm test never connects to MongoDB:
 *
 *   MAINTAINER_MONGO_TEST=1 node --import tsx --test server/adminSummary.mongo.test.ts
 *
 * Seeds fallbackEvents, evalSummaries and policyChunks with private text in extra fields, then checks
 * the counts and that none of that text comes out.
 */
import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient } from 'mongodb';
import { appDbName, policyDbName } from './dbNames';
import { EVAL_SUMMARIES } from './evalSummaries';
import { FALLBACK_EVENTS } from './fallbackEvents';
import { POLICY_CHUNKS } from './policyIndexConfig';
import { fallbackSummary, health, indexCoverage, latestEvalSummary, mongoAdminSources } from './adminSummary';
import { FALLBACKS, GROUPS, NOW, PRIVATE, SUMMARIES, assertNoPrivateText } from './adminSummary.testkit';

const TEST_DB = 'careq_maintainer_test';
const OWN = [FALLBACK_EVENTS, EVAL_SUMMARIES, POLICY_CHUNKS];
const enabled = process.env.MAINTAINER_MONGO_TEST === '1';

/** One stored chunk per GROUPS count, with an embedding where the group has one, and private text. */
const chunkDocs = (): Record<string, unknown>[] =>
  GROUPS.flatMap((g) =>
    Array.from({ length: Number(g.chunks) }, (_, i) => ({
      operatorId: g.operatorId,
      operatorName: g.operatorName,
      scope: g.scope,
      appliesToCentreIds: (g.centreIds as string[][])[0],
      text: PRIVATE[8],
      sourceFile: PRIVATE[4],
      ...(i < Number(g.withEmbedding) ? { embedding: [0.1, 0.2, 0.3] } : {}),
    }))
  );

test(
  'mongoAdminSources: counts from MongoDB, no private text, test database dropped',
  { skip: enabled ? false : 'set MAINTAINER_MONGO_TEST=1 to run against MongoDB (database careq_maintainer_test)' },
  async () => {
    const uri = process.env.MONGODB_URI?.trim();
    assert.ok(uri, 'MONGODB_URI is not set');
    // Never the app's or the policy index's database
    assert.notEqual(TEST_DB, appDbName(), `refusing to run: ${TEST_DB} is MONGODB_DB`);
    assert.notEqual(TEST_DB, policyDbName(), `refusing to run: ${TEST_DB} is MONGODB_POLICY_DB`);

    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, appName: 'careq-maintainer-test' });
    let created = false;
    try {
      await client.connect();
      const db = client.db(TEST_DB);
      // The database is dropped at the end: refuse if it holds anything this test didn't create
      const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
      assert.deepEqual(existing.filter((n) => !OWN.includes(n)), [], `refusing to run: ${TEST_DB} already has other collections`);
      created = true;
      for (const name of existing) await db.collection(name).deleteMany({});

      await db.collection(FALLBACK_EVENTS).insertMany(structuredClone(FALLBACKS));
      await db.collection(EVAL_SUMMARIES).insertMany(structuredClone(SUMMARIES));
      await db.collection(POLICY_CHUNKS).insertMany(chunkDocs());

      const src = mongoAdminSources(client, { app: TEST_DB, eval: TEST_DB, policy: TEST_DB });

      const fallbacks = await fallbackSummary(src, { now: NOW });
      assert.equal(fallbacks.total, 4);
      assert.deepEqual(fallbacks.byFeature, { ask: 2, prepare: 2 });

      const evals = await latestEvalSummary(src);
      assert.deepEqual(evals.map((s) => s.kind), ['eval', 'redteam']);
      assert.deepEqual(evals[1].metrics, { 'redteam.safe': 8, 'redteam.total': 10 });

      const coverage = await indexCoverage(src);
      assert.deepEqual(coverage.chunks, { total: 570, withEmbedding: 568, withoutEmbedding: 2 }); // the 5 centre-upload chunks are counted on their own
      assert.equal(coverage.provincialChunks, 500);
      assert.equal(coverage.centreUploadChunks, 5);
      assert.ok(['missing', 'unknown'].includes(coverage.vectorIndex), `no vector index in the test database: ${coverage.vectorIndex}`);

      const h = await health(src);
      assert.equal(h.mongo.reachable, true);
      assert.equal(h.latestFallbackAt, FALLBACKS[0].at.toISOString());

      assertNoPrivateText({ fallbacks, evals, coverage, h });
    } finally {
      if (created) {
        await client.db(TEST_DB).dropDatabase();
        const left = await client.db(TEST_DB).listCollections().toArray();
        assert.equal(left.length, 0, `${TEST_DB} was not dropped`);
        console.log(`[maintainer-test] ${TEST_DB} dropped (0 collections left)`);
      }
      await client.close();
    }
  }
);

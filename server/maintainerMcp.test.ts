/**
 * The maintainer MCP server through a real MCP client (in memory), over sources seeded with private text
 * (server/adminSummary.testkit.ts): read-only tools only, no private text out, inputs validated, and the
 * entry point refuses a MongoDB user that can write. No MongoDB, no Gemini.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { checkReadOnly, createMaintainerMcpServer, readMaintainerConfig } from './maintainerMcp';
import { PRIVATE, assertNoPrivateText, fakeSources } from './adminSummary.testkit';
import type { AdminSources } from './adminSummary';

async function connect(sources: AdminSources = fakeSources(), healthUrl?: string) {
  const server = createMaintainerMcpServer(sources, { healthUrl });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const textOf = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { type: string; text: string }[]).map((c) => c.text).join('\n');

test('maintainer MCP: exactly four tools, all read-only', async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['get_fallback_summary', 'get_health', 'get_index_coverage', 'get_latest_eval_summary']);
  for (const t of tools) {
    assert.equal(t.annotations?.readOnlyHint, true, t.name);
    assert.equal(t.annotations?.destructiveHint, false, t.name);
  }
  await client.close();
});

test('maintainer MCP: every tool returns counts and labels, no private text', async () => {
  const client = await connect();
  const calls: [string, Record<string, unknown>][] = [
    ['get_health', {}],
    ['get_fallback_summary', {}],
    ['get_fallback_summary', { days: 90 }],
    ['get_latest_eval_summary', {}],
    ['get_latest_eval_summary', { kind: 'redteam' }],
    ['get_index_coverage', {}],
  ];
  for (const [name, args] of calls) {
    const r = await client.callTool({ name, arguments: args });
    assert.ok(!r.isError, `${name}: ${textOf(r)}`);
    assertNoPrivateText(textOf(r));
    assertNoPrivateText(r.structuredContent);
  }
  const fallbacks = await client.callTool({ name: 'get_fallback_summary', arguments: { days: 7 } });
  assert.equal((fallbacks.structuredContent as { total: number }).total, 4);
  const evals = await client.callTool({ name: 'get_latest_eval_summary', arguments: { kind: 'redteam' } });
  assert.deepEqual((evals.structuredContent as { summaries: { kind: string }[] }).summaries.map((s) => s.kind), ['redteam']);
  const health = await client.callTool({ name: 'get_health', arguments: {} });
  assert.equal((health.structuredContent as { liveApp: string }).liveApp, 'not checked (CAREQ_HEALTH_URL not set)');
  await client.close();
});

test('maintainer MCP: invalid inputs are rejected', async () => {
  const client = await connect();
  for (const [name, args] of [
    ['get_fallback_summary', { days: 1000 }],
    ['get_fallback_summary', { days: 2.5 }],
    ['get_fallback_summary', { days: 'all' }],
    ['get_latest_eval_summary', { kind: 'nonsense' }],
  ] as const) {
    const r = await client.callTool({ name, arguments: args }).catch((err: Error) => ({ isError: true, content: [{ type: 'text', text: err.message }] }));
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}`);
  }
  await client.close();
});

test('maintainer MCP: a MongoDB failure gives its error type only', async () => {
  const leaky = new Error(`connection to ${PRIVATE[5]} failed`);
  leaky.name = 'MongoServerSelectionError';
  const client = await connect(fakeSources({ policyChunkGroups: async () => { throw leaky; } }));
  const r = await client.callTool({ name: 'get_index_coverage', arguments: {} });
  assert.equal(r.isError, true);
  assert.equal(textOf(r), 'Could not read the summary (MongoServerSelectionError).');
  await client.close();
});

test('read-only check: accepts the read role, refuses anything that can write or no login', () => {
  const user = [{ user: 'careq-maintainer', db: 'admin' }];
  const read = (db: string) => ({ resource: { db, collection: '' }, actions: ['changeStream', 'collStats', 'dbHash', 'dbStats', 'find', 'killCursors', 'listCollections', 'listIndexes', 'listSearchIndexes'] });
  assert.equal(checkReadOnly({ authInfo: { authenticatedUsers: user, authenticatedUserPrivileges: [read('careq_dev'), read('careq_local')] } }), null);

  const readWrite = { resource: { db: 'careq_dev', collection: '' }, actions: ['find', 'insert', 'update', 'remove', 'dropCollection'] };
  const refused = checkReadOnly({ authInfo: { authenticatedUsers: user, authenticatedUserPrivileges: [read('careq_local'), readWrite] } });
  assert.match(refused ?? '', /can do more than read \(dropCollection, insert, remove, update\)/);
  assert.match(checkReadOnly({ authInfo: { authenticatedUsers: [], authenticatedUserPrivileges: [] } }) ?? '', /no authenticated user/);
  assert.match(checkReadOnly({}) ?? '', /no authenticated user/);
});

test('read-only check: Atlas read role (with planCacheRead) starts; plan-cache changes, writes, deletes and settings are refused', () => {
  const user = [{ user: 'careq-maintainer', db: 'admin' }];
  // As Atlas reported it for a user with read on careq_dev and careq_local
  const atlasRead = (db: string) => ({
    resource: { db, collection: '' },
    actions: ['changeStream', 'collStats', 'dbHash', 'dbStats', 'find', 'killCursors', 'listCollections', 'listIndexes', 'listSearchIndexes', 'planCacheRead'],
  });
  const privileges = [atlasRead('careq_dev'), atlasRead('careq_local')];
  assert.equal(checkReadOnly({ authInfo: { authenticatedUsers: user, authenticatedUserPrivileges: privileges } }), null);

  for (const action of ['planCacheWrite', 'planCacheIndexFilter', 'insert', 'update', 'remove', 'dropDatabase', 'createIndex', 'collMod', 'setParameter']) {
    const extra = { resource: { db: 'careq_dev', collection: '' }, actions: ['find', action] };
    const refused = checkReadOnly({ authInfo: { authenticatedUsers: user, authenticatedUserPrivileges: [...privileges, extra] } });
    assert.equal(refused, `the user can do more than read (${action}); use a user with only the read role`, action);
  }
});

test('config: from the environment only, every setting required, no defaults', () => {
  const ok = readMaintainerConfig({
    MAINTAINER_MONGODB_URI: 'mongodb+srv://reader:pw@cluster.example.net',
    MAINTAINER_APP_DB: 'careq_dev',
    MAINTAINER_EVAL_DB: 'careq_local',
    MAINTAINER_POLICY_DB: 'careq_dev',
  });
  assert.ok('config' in ok);
  assert.deepEqual(ok.config.databases, { app: 'careq_dev', eval: 'careq_local', policy: 'careq_dev' });
  assert.equal(ok.config.healthUrl, undefined);

  const missing = readMaintainerConfig({ MONGODB_URI: 'mongodb://app-user:pw@host', MONGODB_DB: 'careq_dev', CAREQ_HEALTH_URL: 'not a url' });
  assert.ok('problems' in missing);
  assert.equal(missing.problems.length, 5); // the app's own MONGODB_URI is never used
  assert.ok(!missing.problems.join(' ').includes('pw'), 'problems never echo a connection string');

  // The entry point reads no .env file
  const script = fs.readFileSync(new URL('../scripts/maintainer-mcp.ts', import.meta.url), 'utf8');
  assert.ok(!/from ['"]dotenv|import ['"]dotenv/.test(script), 'scripts/maintainer-mcp.ts must not load dotenv');
});

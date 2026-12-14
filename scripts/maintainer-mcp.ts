/**
 * Start CareQ's maintainer MCP server over stdio (see server/maintainerMcp.ts and docs/maintainer-mcp.md).
 *
 *   npm run mcp:maintainer
 *
 * Settings come only from the environment that Claude Desktop's config sets (this script does not load
 * .env, so the app's read-write connection string is never used):
 *   MAINTAINER_MONGODB_URI   a read-only user's connection string (it refuses a user that can write)
 *   MAINTAINER_APP_DB        where the live server records fallbacks (fallbackEvents)
 *   MAINTAINER_EVAL_DB       where npm run eval / eval:redteam saved summaries (evalSummaries)
 *   MAINTAINER_POLICY_DB     the published policy index (policyChunks)
 *   CAREQ_HEALTH_URL         optional: the deployed app's URL, for its public /api/health and /api/config
 *
 * stdout carries the MCP protocol, so this script only logs to stderr, and never the connection string.
 */
import { MongoClient } from 'mongodb';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { mongoAdminSources } from '../server/adminSummary';
import { checkReadOnly, createMaintainerMcpServer, readMaintainerConfig } from '../server/maintainerMcp';

const log = (msg: string) => console.error(`[careq-maintainer] ${msg}`);

const read = readMaintainerConfig(process.env);
if ('problems' in read) {
  for (const p of read.problems) log(p);
  log('not started: set these in the "env" of the Claude Desktop config (docs/maintainer-mcp.md)');
  process.exit(1);
}
const { config } = read;

const client = new MongoClient(config.uri, { serverSelectionTimeoutMS: 8000, appName: 'careq-maintainer-mcp' });
try {
  await client.connect();
  const status = await client.db('admin').command({ connectionStatus: 1, showPrivileges: true });
  const refused = checkReadOnly(status);
  if (refused) {
    log(`not started: ${refused}`);
    await client.close();
    process.exit(1);
  }
} catch (err) {
  log(`not started: could not connect to MongoDB (${err instanceof Error ? err.name : 'Error'})`);
  await client.close().catch(() => {});
  process.exit(1);
}

const { app, eval: evalDb, policy } = config.databases;
log(`read-only user confirmed; reading app=${app}, eval=${evalDb}, policy=${policy}; live app check ${config.healthUrl ? 'on' : 'off'}`);

const server = createMaintainerMcpServer(mongoAdminSources(client, config.databases), { healthUrl: config.healthUrl });
await server.connect(new StdioServerTransport());
log('ready on stdio');

const shutdown = async () => {
  await server.close().catch(() => {});
  await client.close().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

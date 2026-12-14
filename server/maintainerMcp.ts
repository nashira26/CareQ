/**
 * CareQ's maintainer MCP server: read-only tools for the admin, used from Claude Desktop.
 *
 *   get_health                       MongoDB reachable, newest fallback and eval, live app (if CAREQ_HEALTH_URL)
 *   get_fallback_summary(days?)      Ask and Prepare fallbacks counted by feature, flow, step, cause, model, day
 *   get_latest_eval_summary(kind?)   the newest eval / eval-prepare / redteam summary numbers
 *   get_index_coverage               policy index: chunks, operators, demo centres with a handbook
 *
 * Each tool only calls a function in server/adminSummary.ts (counts and labels, never private text).
 * Separate from the document-search server (server/mcpServer.ts). Started by scripts/maintainer-mcp.ts,
 * which connects with a read-only MongoDB user and refuses one that can write (checkReadOnly below).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DEFAULT_DAYS, MAX_DAYS, fallbackSummary, health, indexCoverage, latestEvalSummary, type AdminDatabases, type AdminSources } from './adminSummary';

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** A tool's result: JSON text plus the same object as structured content. A failure gives its error type only. */
async function answer(run: () => Promise<object>) {
  try {
    const value = JSON.parse(JSON.stringify(await run())) as Record<string, unknown>;
    return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }], structuredContent: value };
  } catch (err) {
    // Never the message: a driver error can name hosts or users
    const name = err instanceof Error && /^[A-Za-z]{1,60}$/.test(err.name) ? err.name : 'Error';
    return { isError: true, content: [{ type: 'text' as const, text: `Could not read the summary (${name}).` }] };
  }
}

export function createMaintainerMcpServer(sources: AdminSources, opts: { healthUrl?: string } = {}): McpServer {
  const server = new McpServer({ name: 'careq-maintainer', version: '1.0.0' });

  server.registerTool(
    'get_health',
    {
      title: 'CareQ health',
      description:
        'Whether MongoDB is reachable, which databases are read, when the last fallback was recorded and when each eval last ran. If CAREQ_HEALTH_URL is set, also the live app\'s public health and which Prepare and Ask flows are live.',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => answer(() => health(sources, { healthUrl: opts.healthUrl }))
  );

  server.registerTool(
    'get_fallback_summary',
    {
      title: 'Fallback summary',
      description:
        'How often Ask CareQ and Prepare with AI fell back to their basic answer, counted by feature, flow (custom or langgraph), step, cause, model and day. Counts only.',
      inputSchema: {
        days: z.number().int().min(1).max(MAX_DAYS).optional().describe(`Days to cover, including today (default ${DEFAULT_DAYS}, at most ${MAX_DAYS}).`),
      },
      annotations: READ_ONLY,
    },
    ({ days }) => answer(() => fallbackSummary(sources, { days }))
  );

  server.registerTool(
    'get_latest_eval_summary',
    {
      title: 'Latest eval summary',
      description:
        'The newest saved summary numbers of npm run eval (kind eval), its Prepare-only run (eval-prepare) and npm run eval:redteam (redteam): metrics, models, pacing and which model answered. Omit kind for all three.',
      inputSchema: {
        kind: z.enum(['eval', 'eval-prepare', 'redteam']).optional().describe('One kind of run; omit for the newest of each.'),
      },
      annotations: READ_ONLY,
    },
    ({ kind }) => answer(async () => ({ summaries: await latestEvalSummary(sources, kind) }))
  );

  server.registerTool(
    'get_index_coverage',
    {
      title: 'Policy index coverage',
      description:
        'The published policy index: chunk counts with and without embeddings, the vector index status, each operator\'s handbook, each demo centre with its operator and whether its handbook is indexed (and under which operator), and how many chunks come from centres\' own uploads (a count only).',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => answer(() => indexCoverage(sources))
  );

  return server;
}

// ---------------- Configuration and the read-only check ----------------

export interface MaintainerConfig {
  uri: string;
  databases: AdminDatabases;
  healthUrl?: string;
}

const DB_NAME = /^[A-Za-z0-9_-]{1,63}$/;

/** Settings from the environment (Claude Desktop's config), never from .env. Missing or invalid → problems. */
export function readMaintainerConfig(env: Record<string, string | undefined>): { config: MaintainerConfig } | { problems: string[] } {
  const problems: string[] = [];
  const uri = env.MAINTAINER_MONGODB_URI?.trim() ?? '';
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) problems.push('MAINTAINER_MONGODB_URI is not set (the read-only user\'s connection string)');
  const db = (key: string) => {
    const v = env[key]?.trim() ?? '';
    if (!DB_NAME.test(v)) problems.push(`${key} is not set (a database name)`);
    return v;
  };
  const databases = { app: db('MAINTAINER_APP_DB'), eval: db('MAINTAINER_EVAL_DB'), policy: db('MAINTAINER_POLICY_DB') };
  const healthUrl = env.CAREQ_HEALTH_URL?.trim() || undefined;
  if (healthUrl && !/^https?:\/\/[^\s]+$/.test(healthUrl)) problems.push('CAREQ_HEALTH_URL is not an http(s) URL');
  return problems.length ? { problems } : { config: { uri, databases, ...(healthUrl ? { healthUrl } : {}) } };
}

/**
 * The actions MongoDB's built-in read role grants: anything else means the user can change something.
 * planCacheRead (Atlas's read role has it) only lists cached query plans; planCacheWrite and
 * planCacheIndexFilter, which change them, are not allowed.
 */
export const READ_ACTIONS: ReadonlySet<string> = new Set([
  'changeStream',
  'collStats',
  'dbHash',
  'dbStats',
  'find',
  'killCursors',
  'listCollections',
  'listIndexes',
  'listSearchIndexes',
  'planCacheRead',
]);

interface ConnectionStatus {
  authInfo?: { authenticatedUsers?: unknown[]; authenticatedUserPrivileges?: { actions?: unknown }[] };
}

/** null if the connected user can only read; otherwise why the server refuses to start. */
export function checkReadOnly(status: ConnectionStatus): string | null {
  const users = status.authInfo?.authenticatedUsers ?? [];
  if (!users.length) return 'no authenticated user (a server without access control lets anyone write)';
  const actions = new Set((status.authInfo?.authenticatedUserPrivileges ?? []).flatMap((p) => (Array.isArray(p.actions) ? p.actions : [])));
  const extra = [...actions].filter((a) => typeof a !== 'string' || !READ_ACTIONS.has(a)).map(String).sort();
  if (extra.length) return `the user can do more than read (${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ', …' : ''}); use a user with only the read role`;
  return null;
}

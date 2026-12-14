/**
 * Maintainer summaries: health, fallbacks, the latest eval results and policy-index coverage. Used by the
 * maintainer MCP server (read-only tools) and, later, an admin dashboard.
 *
 * Counts, dates, model names, database names and published organisations only: never a question,
 * answer, note, file name, child or parent text, and never a connection string. Each query reads only
 * listed fields, and what comes back goes through the same filters as when it was written
 * (toFallbackEvent, sanitizeEvalSummary).
 *
 * Three databases, named explicitly (the MCP server's config sets them):
 *   app     fallbackEvents (written by the live server)
 *   eval    evalSummaries (written by npm run eval / eval:redteam where they run)
 *   policy  policyChunks (the published policy index)
 */
import type { MongoClient } from 'mongodb';
import { toFallbackEvent, FALLBACK_EVENTS, type FallbackEvent } from './fallbackEvents';
import { EVAL_SUMMARIES, sanitizeEvalSummary, type EvalKind, type EvalSummary } from './evalSummaries';
import { POLICY_CHUNKS, VECTOR_INDEX_NAME } from './policyIndexConfig';
import { DEMO_CENTRES } from '../src/data/demoCentres';

export const DEFAULT_DAYS = 7;
export const MAX_DAYS = 90;
export const HEALTH_TIMEOUT_MS = 5000;
const EVAL_KINDS: readonly EvalKind[] = ['eval', 'eval-prepare', 'redteam'];

export interface AdminDatabases {
  app: string;
  eval: string;
  policy: string;
}

/** One group of policy chunks (an operator's handbook, or the provincial manual): counts only. */
export interface ChunkGroup {
  operatorId: unknown;
  operatorName: unknown;
  scope: unknown;
  chunks: unknown;
  withEmbedding: unknown;
  /** The centres the group's chunks apply to (arrays of centre IDs). */
  centreIds: unknown;
}

/** What the summaries read. The MongoDB version is mongoAdminSources; tests use in-memory data. */
export interface AdminSources {
  databases: AdminDatabases;
  /** Round trip to MongoDB in ms; throws if it can't be reached. */
  ping(): Promise<number>;
  fallbackEvents(since: Date): Promise<unknown[]>;
  latestFallbackAt(): Promise<Date | null>;
  /** The newest summary of each kind (or of one kind). */
  latestEvalSummaries(kind?: EvalKind): Promise<unknown[]>;
  policyChunkGroups(): Promise<ChunkGroup[]>;
  vectorIndexStatus(): Promise<'ready' | 'building' | 'missing' | 'unknown'>;
}

// ---------------- Health ----------------

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | 'not exposed' => (allowed.includes(v as T) ? (v as T) : 'not exposed');

/** The deployed app's public /api/health and /api/config: only these fields, only these values. */
async function liveApp(baseUrl: string, fetchFn: FetchLike) {
  const base = baseUrl.replace(/\/+$/, '');
  const get = async (path: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    try {
      const res = await fetchFn(`${base}${path}`, { signal: controller.signal });
      // /api/health answers 503 with its JSON when degraded
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) throw Object.assign(new Error('no JSON'), { reason: `HTTP ${res.status}` });
      return body;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const [h, c] = await Promise.all([get('/api/health'), get('/api/config')]);
    return {
      reachable: true as const,
      status: oneOf(h.status, ['ok', 'degraded'] as const),
      dataMode: oneOf(h.dataMode, ['mongo', 'local'] as const),
      mongo: oneOf(h.mongo, ['up', 'down', 'not used'] as const),
      geminiKeyConfigured: h.geminiKeyConfigured === true,
      prepareFlow: oneOf(c.prepareFlow, ['custom', 'langgraph'] as const),
      askFlow: oneOf(c.askFlow, ['custom', 'langgraph'] as const),
    };
  } catch (err) {
    const e = err as { name?: string; reason?: string };
    return { reachable: false as const, reason: e.reason ?? (e.name === 'AbortError' ? 'timeout' : 'unreachable') };
  }
}

export async function health(src: AdminSources, opts: { healthUrl?: string; fetch?: FetchLike } = {}) {
  let mongo: { reachable: true; pingMs: number } | { reachable: false } = { reachable: false };
  try {
    mongo = { reachable: true, pingMs: Math.round(await src.ping()) };
  } catch {
    // reported as not reachable
  }
  const [latestFallbackAt, evals] = mongo.reachable
    ? await Promise.all([src.latestFallbackAt().catch(() => null), latestEvalSummary(src).catch(() => [])])
    : [null, []];
  const fetchFn = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  return {
    mongo,
    databases: { ...src.databases },
    latestFallbackAt: latestFallbackAt?.toISOString() ?? null,
    latestEvalAt: Object.fromEntries(evals.map((e) => [e.kind, e.at.toISOString()])),
    // Off unless CAREQ_HEALTH_URL is set
    liveApp: opts.healthUrl ? await liveApp(opts.healthUrl, fetchFn) : 'not checked (CAREQ_HEALTH_URL not set)',
  };
}

// ---------------- Fallbacks ----------------

const count = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export async function fallbackSummary(src: AdminSources, opts: { days?: number; now?: Date } = {}) {
  const asked = Number(opts.days ?? DEFAULT_DAYS);
  const days = Number.isFinite(asked) ? Math.min(MAX_DAYS, Math.max(1, Math.floor(asked))) : DEFAULT_DAYS;
  const now = opts.now ?? new Date();
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  const events: FallbackEvent[] = (await src.fallbackEvents(since))
    .map((d) => (d && typeof d === 'object' && (d as { at?: unknown }).at instanceof Date ? toFallbackEvent(d as never, (d as { at: Date }).at) : null))
    .filter((e): e is FallbackEvent => e !== null && e.at >= since && e.at <= now);
  const byFeature: Record<string, number> = {};
  const byFlow: Record<string, number> = {};
  const byStep: Record<string, number> = {};
  const byCause: Record<string, number> = {};
  const byModel: Record<string, number> = {};
  const perDay = new Map<string, { ask: number; prepare: number }>();
  for (let i = 0; i < days; i++) perDay.set(dayOf(new Date(+since + i * 86_400_000)), { ask: 0, prepare: 0 });
  for (const e of events) {
    count(byFeature, e.feature);
    count(byFlow, `${e.feature} ${e.flow}`);
    if (e.step) count(byStep, e.step);
    count(byCause, e.cause);
    count(byModel, e.model ?? 'unknown');
    const day = perDay.get(dayOf(e.at));
    if (day) day[e.feature]++;
  }
  return {
    days,
    since: since.toISOString(),
    total: events.length,
    byFeature,
    byFlow,
    byStep,
    byCause,
    byModel,
    byDay: [...perDay].map(([day, c]) => ({ day, ...c })),
  };
}

// ---------------- Evals ----------------

export async function latestEvalSummary(src: AdminSources, kind?: EvalKind): Promise<EvalSummary[]> {
  if (kind && !EVAL_KINDS.includes(kind)) return [];
  const docs = await src.latestEvalSummaries(kind);
  return docs
    .map(sanitizeEvalSummary)
    .filter((s): s is EvalSummary => s !== null && (!kind || s.kind === kind))
    .sort((a, b) => EVAL_KINDS.indexOf(a.kind) - EVAL_KINDS.indexOf(b.kind));
}

// ---------------- Policy index ----------------

/** A centre's own uploads have operatorId "self-…": counted, never listed. */
const isUpload = (operatorId: unknown) => typeof operatorId === 'string' && operatorId.startsWith('self-');
const safeName = (v: unknown) => (typeof v === 'string' && /^[^\r\n]{1,120}$/.test(v) ? v : null);
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** A demo centre as indexCoverage lists it: its operator from the open data (public), never guessed. */
export interface DemoCentreLike {
  id: string;
  name: string;
  /** From the Ontario open data; the fictional CareQ Demo Centre has none. */
  operator?: string;
}
const NO_OPERATOR = 'none (fictional centre)';

export async function indexCoverage(src: AdminSources, demoCentres: DemoCentreLike[] = DEMO_CENTRES) {
  const [groups, vectorIndex] = await Promise.all([src.policyChunkGroups(), src.vectorIndexStatus().catch(() => 'unknown' as const)]);
  const published = groups.filter((g) => !isUpload(g.operatorId));
  const uploads = groups.filter((g) => isUpload(g.operatorId));
  // centre ID -> the operator names its indexed handbook is filed under
  const indexedUnder = new Map<string, Set<string>>();
  for (const g of published.filter((x) => x.scope === 'operator')) {
    const name = safeName(g.operatorName) ?? safeName(g.operatorId) ?? 'unnamed';
    const ids = (Array.isArray(g.centreIds) ? g.centreIds.flat() : []).filter((id): id is string => typeof id === 'string');
    for (const id of ids) indexedUnder.set(id, (indexedUnder.get(id) ?? new Set()).add(name));
  }
  const centre = (c: DemoCentreLike) => ({ centre: c.name, operator: safeName(c.operator) ?? NO_OPERATOR });
  const sum = (gs: ChunkGroup[], k: 'chunks' | 'withEmbedding') => gs.reduce((t, g) => t + n(g[k]), 0);
  return {
    vectorIndex,
    chunks: { total: sum(published, 'chunks'), withEmbedding: sum(published, 'withEmbedding'), withoutEmbedding: sum(published, 'chunks') - sum(published, 'withEmbedding') },
    provincialChunks: sum(published.filter((g) => g.scope === 'provincial'), 'chunks'),
    operators: published
      .filter((g) => g.scope === 'operator')
      .map((g) => ({ operator: safeName(g.operatorName) ?? safeName(g.operatorId) ?? 'unnamed', chunks: n(g.chunks), withEmbedding: n(g.withEmbedding) }))
      .sort((a, b) => a.operator.localeCompare(b.operator)),
    // Each demo centre with its operator; indexedUnder: the operator its handbook is filed under in the index
    demoCentres: {
      withHandbook: demoCentres
        .filter((c) => indexedUnder.has(c.id))
        .map((c) => ({ ...centre(c), indexedUnder: [...indexedUnder.get(c.id)!].sort() })),
      withoutHandbook: demoCentres.filter((c) => !indexedUnder.has(c.id)).map(centre),
    },
    // Centres' own uploaded documents: a count only (no centre, file or text)
    centreUploadChunks: sum(uploads, 'chunks'),
  };
}

// ---------------- MongoDB ----------------

const FALLBACK_FIELDS = { _id: 0, feature: 1, flow: 1, step: 1, cause: 1, model: 1, at: 1 } as const;
const SUMMARY_FIELDS = { _id: 0, kind: 1, runId: 1, at: 1, minutes: 1, paceSeconds: 1, models: 1, metrics: 1, answeredBy: 1, byCategory: 1, stoppedEarly: 1 } as const;
const MAX_EVENTS = 100_000;

/** The sources over one client (the maintainer's read-only user). Only reads; only listed fields. */
export function mongoAdminSources(client: MongoClient, databases: AdminDatabases): AdminSources {
  const app = client.db(databases.app);
  const evalDb = client.db(databases.eval);
  const policy = client.db(databases.policy).collection(POLICY_CHUNKS);
  return {
    databases,
    async ping() {
      const started = performance.now();
      await app.command({ ping: 1 });
      return performance.now() - started;
    },
    fallbackEvents: (since) => app.collection(FALLBACK_EVENTS).find({ at: { $gte: since } }, { projection: FALLBACK_FIELDS }).limit(MAX_EVENTS).toArray(),
    async latestFallbackAt() {
      const d = await app.collection(FALLBACK_EVENTS).findOne({}, { sort: { at: -1 }, projection: { _id: 0, at: 1 } });
      return d?.at instanceof Date ? d.at : null;
    },
    async latestEvalSummaries(kind) {
      const kinds = kind ? [kind] : EVAL_KINDS;
      const docs = await Promise.all(kinds.map((k) => evalDb.collection(EVAL_SUMMARIES).findOne({ kind: k }, { sort: { at: -1 }, projection: SUMMARY_FIELDS })));
      return docs.filter((d) => d !== null);
    },
    policyChunkGroups: () =>
      policy
        .aggregate<ChunkGroup>([
          {
            $group: {
              _id: { operatorId: '$operatorId', operatorName: '$operatorName', scope: '$scope' },
              chunks: { $sum: 1 },
              withEmbedding: { $sum: { $cond: [{ $isArray: '$embedding' }, 1, 0] } },
              centreIds: { $addToSet: '$appliesToCentreIds' },
            },
          },
          { $project: { _id: 0, operatorId: '$_id.operatorId', operatorName: '$_id.operatorName', scope: '$_id.scope', chunks: 1, withEmbedding: 1, centreIds: 1 } },
        ])
        .toArray(),
    async vectorIndexStatus() {
      try {
        const [idx] = (await policy.listSearchIndexes(VECTOR_INDEX_NAME).toArray()) as { queryable?: boolean; status?: string }[];
        if (!idx) return 'missing';
        return idx.queryable || idx.status === 'READY' ? 'ready' : 'building';
      } catch {
        return 'unknown'; // e.g. the read-only user may not list search indexes
      }
    },
  };
}

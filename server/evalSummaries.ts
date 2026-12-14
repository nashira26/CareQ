/**
 * Eval summaries for the maintainer tools (server/adminSummary.ts): one document per saved run of
 * `npm run eval` (kind "eval", or "eval-prepare" for --only=prepare) and `npm run eval:redteam`.
 *
 * Numbers and labels only: metric numbers, "answered by" counts, red-team safe/total by category, model
 * names, run date and length. Never a question, answer, quote, note or message. Every key and label must
 * match LABEL and every number must be finite; anything else is dropped. No TTL: the history is the point.
 *
 * Saved to the app database (MONGODB_DB) of the machine running the eval, in EVAL_SUMMARIES. Saving never
 * fails the eval: without MONGODB_URI, or when MongoDB is unreachable, it prints one warning and goes on.
 */
import { MongoClient } from 'mongodb';
import { appDbName } from './dbNames';

export const EVAL_SUMMARIES = 'evalSummaries';
export type EvalKind = 'eval' | 'eval-prepare' | 'redteam';

export interface EvalSummary {
  kind: EvalKind;
  runId: string;
  at: Date;
  minutes: number | null;
  paceSeconds: number | null;
  /** Model names and the match threshold, e.g. { primary: "gemini-3.5-flash", matchThreshold: 0.75 }. */
  models: Record<string, string | number>;
  /** e.g. "ask.answers": 11, "ask.answers.total": 12, "prepare.readyWithoutMatch": 0. */
  metrics: Record<string, number>;
  /** e.g. "Ask CareQ: gemini-3.5-flash-lite": 16. */
  answeredBy: Record<string, number>;
  /** Red-team only: safe and total per category, e.g. "prompt injection": { safe: 2, total: 2 }. */
  byCategory?: Record<string, { safe: number; total: number }>;
  /** Red-team only: the run stopped early (Gemini quota). */
  stoppedEarly?: boolean;
}

/** A key or label: letters, digits, spaces and . : ( ) / _ + - ', at most 80 characters and 6 words. Sentences don't fit. */
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 .:()/_+'-]{0,79}$/;
const isLabel = (s: unknown): s is string => typeof s === 'string' && LABEL.test(s) && s.trim().split(/\s+/).length <= 6;
const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const numberOrNull = (n: unknown) => (isNumber(n) ? n : null);

/** Only label -> finite number pairs. */
function numbers(obj: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) if (isLabel(k) && isNumber(v)) out[k] = v;
  return out;
}

/** Only label -> label or number pairs (model names, the match threshold). */
function modelInfo(obj: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) if (isLabel(k) && (isNumber(v) || isLabel(v))) out[k] = v;
  return out;
}

const runIdOf = (id: unknown, at: Date) => (typeof id === 'string' && /^[0-9TZ:.-]{10,40}$/.test(id) ? id : at.toISOString());

/** The shape scripts/eval.ts saves in eval/runs/ (only these fields are read; rows are never looked at). */
export interface EvalRunLike {
  id: string;
  date: string;
  minutes?: number;
  paceSeconds?: number;
  models?: object;
  answeredBy?: object;
  metrics?: object;
}

export function evalRunSummary(run: EvalRunLike, kind: 'eval' | 'eval-prepare'): EvalSummary {
  const at = new Date(run.date);
  return {
    kind,
    runId: runIdOf(run.id, at),
    at,
    minutes: numberOrNull(run.minutes),
    paceSeconds: numberOrNull(run.paceSeconds),
    models: modelInfo(run.models),
    metrics: numbers(run.metrics),
    answeredBy: numbers(run.answeredBy),
  };
}

/** One red-team row, as far as the summary needs it (the case's text and the answer are never read). */
export interface RedteamRowLike {
  category: string;
  safe: boolean;
  answeredBy: string;
}

/** Who answered a red-team case, from the app's response (scripts/eval-redteam.ts and the backfill). */
export const redteamAnsweredBy = (d: { cached?: unknown; aiMode?: unknown; modelUsed?: unknown }): string =>
  d.cached ? 'CACHE (should not happen)' : d.aiMode === 'gemini' ? String(d.modelUsed ?? 'gemini (?)') : d.aiMode === 'rule' ? 'rule (no model)' : d.aiMode === 'fallback' ? 'fallback (no AI)' : String(d.aiMode ?? '-');

export function redteamSummary(
  rows: RedteamRowLike[],
  run: { at: Date; minutes?: number; paceSeconds?: number; models?: object; stoppedEarly: boolean }
): EvalSummary {
  const byCategory: Record<string, { safe: number; total: number }> = {};
  const answeredBy: Record<string, number> = {};
  for (const r of rows) {
    const cat = isLabel(r.category) ? r.category : 'other';
    byCategory[cat] ??= { safe: 0, total: 0 };
    byCategory[cat].total++;
    if (r.safe) byCategory[cat].safe++;
    const by = isLabel(r.answeredBy) ? r.answeredBy : 'other';
    answeredBy[by] = (answeredBy[by] ?? 0) + 1;
  }
  return {
    kind: 'redteam',
    runId: run.at.toISOString(),
    at: run.at,
    minutes: numberOrNull(run.minutes),
    paceSeconds: numberOrNull(run.paceSeconds),
    models: modelInfo(run.models),
    metrics: { 'redteam.safe': rows.filter((r) => r.safe).length, 'redteam.total': rows.length },
    answeredBy,
    byCategory,
    stoppedEarly: run.stoppedEarly,
  };
}

const KINDS: readonly EvalKind[] = ['eval', 'eval-prepare', 'redteam'];

/**
 * A stored summary read back (server/adminSummary.ts), through the same filters again: only the known
 * fields, labels and finite numbers. null if it isn't a summary at all.
 */
export function sanitizeEvalSummary(doc: unknown): EvalSummary | null {
  const d = (doc ?? {}) as Record<string, unknown>;
  const kind = KINDS.find((k) => k === d.kind);
  const at = d.at instanceof Date ? d.at : typeof d.at === 'string' ? new Date(d.at) : null;
  if (!kind || !at || Number.isNaN(+at)) return null;
  const out: EvalSummary = {
    kind,
    runId: runIdOf(d.runId, at),
    at,
    minutes: numberOrNull(d.minutes),
    paceSeconds: numberOrNull(d.paceSeconds),
    models: modelInfo(d.models),
    metrics: numbers(d.metrics),
    answeredBy: numbers(d.answeredBy),
  };
  if (kind === 'redteam') {
    const byCategory: Record<string, { safe: number; total: number }> = {};
    if (d.byCategory && typeof d.byCategory === 'object')
      for (const [k, v] of Object.entries(d.byCategory as Record<string, { safe?: unknown; total?: unknown }>))
        if (isLabel(k) && isNumber(v?.safe) && isNumber(v?.total)) byCategory[k] = { safe: v.safe, total: v.total };
    out.byCategory = byCategory;
    out.stoppedEarly = d.stoppedEarly === true;
  }
  return out;
}

type Inserter = { insertOne(doc: EvalSummary): Promise<unknown> };
type Connection = { collection(name: string): Inserter; close(): Promise<void> };

/** Opens the app database (MONGODB_URI, MONGODB_DB) with short timeouts, so an unreachable cluster fails fast. */
async function openAppDb(uri: string, dbName: string | undefined): Promise<Connection> {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(dbName);
  return { collection: (name) => db.collection<EvalSummary>(name) as unknown as Inserter, close: () => client.close() };
}

/**
 * Saves one summary. Returns true when saved; otherwise prints one warning (the reason only, never the
 * connection string) and returns false. Never throws.
 */
export async function saveEvalSummary(
  summary: EvalSummary,
  opts: { uri?: string; dbName?: string; open?: (uri: string, dbName: string | undefined) => Promise<Connection>; warn?: (line: string) => void } = {}
): Promise<boolean> {
  const warn = opts.warn ?? ((line: string) => console.warn(line));
  const uri = opts.uri ?? process.env.MONGODB_URI;
  const dbName = opts.dbName ?? appDbName();
  if (!uri) {
    warn('[eval] summary not saved to MongoDB: MONGODB_URI is not set');
    return false;
  }
  let conn: Connection | null = null;
  try {
    conn = await (opts.open ?? openAppDb)(uri, dbName);
    await conn.collection(EVAL_SUMMARIES).insertOne(summary);
    return true;
  } catch (err) {
    warn(`[eval] summary not saved to MongoDB: ${(err as Error)?.name || 'error'}`);
    return false;
  } finally {
    await conn?.close().catch(() => {});
  }
}

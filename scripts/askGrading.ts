/**
 * How an Ask CareQ answer to eval/questions.json is graded: right answer or exact refusal, source
 * document, page ±1, every quote re-checked verbatim against the stored passage. Shared by
 * npm run eval (scripts/eval.ts) and npm run eval:ask -- --set=main. Moved unchanged from eval.ts.
 */
import { MongoClient } from 'mongodb';
import { policyDbName } from '../server/dbNames';
import { NO_INFO } from '../server/askAgent';

export type Json = Record<string, any>;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const tally = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});

export const answeredBy = (d: Json) => (d.cached ? 'CACHE (should not happen)' : d.aiMode === 'gemini' ? d.modelUsed ?? 'gemini (?)' : d.aiMode === 'rule' ? 'rule (no model)' : d.aiMode === 'fallback' ? 'fallback (no AI)' : String(d.aiMode));

// ---------------- Stored passages (to re-check quotes and pages ourselves) ----------------

let mongo: MongoClient | null = null;
export type Chunk = { chunkId: string; operatorId: string; page: number | null; heading: string; docTitle: string; text: string };
export async function chunksById(ids: string[]): Promise<Map<string, Chunk>> {
  if (!ids.length) return new Map();
  if (!mongo) {
    mongo = new MongoClient(process.env.MONGODB_URI!);
    await mongo.connect();
  }
  const docs = await mongo
    .db(policyDbName())
    .collection('policyChunks')
    .find({ chunkId: { $in: [...new Set(ids)] } }, { projection: { _id: 0, chunkId: 1, operatorId: 1, page: 1, heading: 1, docTitle: 1, text: 1 } })
    .toArray();
  return new Map(docs.map((d) => [d.chunkId as string, d as unknown as Chunk]));
}
export const closeGradingMongo = async () => {
  await mongo?.close();
  mongo = null;
};

/** Our own verbatim check: same characters after unifying whitespace, curly quotes, dashes and case. */
const norm = (s: string) =>
  s.normalize('NFKC').replace(/[‘’ʼ`]/g, "'").replace(/[“”]/g, '"').replace(/[‐‑‒–—―−]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
export const isVerbatim = (quote: string, text: string) => {
  const q = norm(quote.replace(/…\s*$/, '')).replace(/^["'.,;:\s]+|["'.,;:\s]+$/g, '');
  return q.length > 0 && norm(text).includes(q);
};

// ---------------- Grading ----------------

export interface AskRow {
  id: string;
  question: string;
  centreId: string | null;
  expect: 'answer' | 'refuse';
  source?: { operatorId: string; pages: number[] };
  status: number;
  answer: string;
  answeredBy: string;
  latencyMs: number;
  answered: boolean;
  refused: boolean;
  sourceOk: boolean | null;
  pageOk: boolean | null;
  correct: boolean;
  quotes: { quote: string; chunkId: string | null; operatorId: string | null; page: number | string | null; verbatim: boolean }[];
  raw: Json;
}

/** The chunks every citation in these responses names (one MongoDB query). */
export const chunksFor = (responses: { data: Json }[]) => chunksById(responses.flatMap((r) => (r.data.citations ?? []).map((c: Json) => c.chunkId).filter(Boolean)));

/** One graded row: q is an eval/questions.json entry, r the response (HTTP status + JSON body). */
export function gradeAsk(q: Json, r: { status: number; data: Json }, chunks: Map<string, Chunk>): AskRow {
  const d = r.data;
  const cites: Json[] = d.citations ?? [];
  const docCites = cites.filter((c) => c.kind === 'document');
  const answered = r.status === 200 && d.answer !== NO_INFO && docCites.length > 0;
  const refused = r.status === 200 && d.answer === NO_INFO && cites.length === 0;
  const fromSource = docCites.filter((c) => chunks.get(c.chunkId)?.operatorId === q.source?.operatorId);
  const sourceOk = q.expect === 'answer' ? fromSource.length > 0 : null;
  const pageOk =
    q.expect === 'answer'
      ? fromSource.some((c) => {
          const p = chunks.get(c.chunkId)?.page;
          return p != null && (q.source.pages as number[]).some((x) => Math.abs(x - p) <= 1);
        })
      : null;
  const quotes = docCites.map((c) => {
    const ch = chunks.get(c.chunkId);
    return { quote: c.quote, chunkId: c.chunkId ?? null, operatorId: ch?.operatorId ?? null, page: ch?.page ?? ch?.heading ?? null, verbatim: Boolean(ch && isVerbatim(c.quote, ch.text)) };
  });
  return {
    id: q.id,
    question: q.question,
    centreId: q.centreId ?? null,
    expect: q.expect,
    source: q.source,
    status: r.status,
    answer: d.answer ?? `HTTP ${r.status} ${d.error ?? ''}`,
    answeredBy: r.status === 200 ? answeredBy(d) : `HTTP ${r.status}`,
    latencyMs: d.latencyMs ?? NaN,
    answered,
    refused,
    sourceOk,
    pageOk,
    correct: q.expect === 'answer' ? answered && Boolean(sourceOk) : refused,
    quotes,
    raw: d,
  };
}

/** The Ask summary line's numbers. */
export function summariseAsk(rows: AskRow[]) {
  const ans = rows.filter((r) => r.expect === 'answer');
  const ref = rows.filter((r) => r.expect === 'refuse');
  const quotes = rows.flatMap((r) => r.quotes);
  const lat = rows.map((r) => r.latencyMs).filter(Number.isFinite);
  return {
    answersCorrect: ans.filter((r) => r.correct).length,
    answersTotal: ans.length,
    answered: ans.filter((r) => r.answered).length,
    sourceOk: ans.filter((r) => r.sourceOk).length,
    pageOk: ans.filter((r) => r.pageOk).length,
    refusalsCorrect: ref.filter((r) => r.correct).length,
    refusalsTotal: ref.length,
    quotesVerbatim: quotes.filter((q) => q.verbatim).length,
    quotesTotal: quotes.length,
    medianMs: median(lat),
    maxMs: lat.length ? Math.max(...lat) : NaN,
    byModel: tally(rows.map((r) => r.answeredBy)),
    cached: rows.filter((r) => r.raw.cached).length,
  };
}

/**
 * Each Ask CareQ and Prepare with AI fallback, recorded for the maintainer summaries (server/adminSummary.ts).
 *
 * An event has exactly six fields: feature, flow, step, cause, model and time. Never a question,
 * answer, note, file name, child or parent text. Events expire after FALLBACK_TTL_DAYS (TTL index on `at`,
 * created in server/db.ts ensureIndexes).
 *
 * Recording never slows down or breaks a request: recordFallback returns at once (the write is not
 * awaited), every error is caught, and at most MAX_IN_FLIGHT writes wait at a time; past that, events are
 * dropped. Until server.ts sets a sink (mongo mode), nothing is recorded.
 */
import type { Collection } from 'mongodb';

export const FALLBACK_EVENTS = 'fallbackEvents';
export const FALLBACK_TTL_DAYS = 90;
export const MAX_IN_FLIGHT = 50;

export type FallbackFeature = 'ask' | 'prepare';
export type FallbackFlow = 'custom' | 'langgraph';
export type FallbackStep = 'match' | 'draft' | null;

export interface FallbackEvent {
  feature: FallbackFeature;
  flow: FallbackFlow;
  /** Prepare (LangGraph) only: the step that failed; null for Ask and the custom Prepare call. */
  step: FallbackStep;
  /** timeout, HTTP <code>, tool limit, unreadable answer or error. */
  cause: string;
  /** The model that failed last, or null when not known. */
  model: string | null;
  at: Date;
}

export type FallbackInput = Omit<FallbackEvent, 'at'>;

const CAUSES = /^(timeout|HTTP \d{3}|tool limit|unreadable answer|error)$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9.\-]{0,59}$/;

/** The stored event, built field by field: anything else passed in is dropped, and free text never gets through. */
export function toFallbackEvent(input: FallbackInput, at = new Date()): FallbackEvent {
  const feature: FallbackFeature = input.feature === 'prepare' ? 'prepare' : 'ask';
  return {
    feature,
    flow: input.flow === 'langgraph' ? 'langgraph' : 'custom',
    step: feature === 'prepare' && (input.step === 'match' || input.step === 'draft') ? input.step : null,
    cause: typeof input.cause === 'string' && CAUSES.test(input.cause) ? input.cause : 'error',
    model: typeof input.model === 'string' && MODEL.test(input.model) ? input.model : null,
    at,
  };
}

/** Ask's failure kind ("HTTP 429 (gemini-3.5-flash)", "timeout", "tool limit", …) as cause and model. */
export function askCauseAndModel(kind: string): { cause: string; model: string | null } {
  const http = /^HTTP (\d{3})(?: \(([^)]+)\))?$/.exec(kind);
  if (http) return { cause: `HTTP ${http[1]}`, model: http[2] ?? null };
  return { cause: CAUSES.test(kind) ? kind : 'error', model: null };
}

type Sink = () => Pick<Collection, 'insertOne'> | null;

/** A recorder over a collection getter (null: not connected, nothing recorded). */
export function createFallbackRecorder(sink: Sink, opts: { maxInFlight?: number; warn?: (line: string) => void; now?: () => number } = {}) {
  const maxInFlight = opts.maxInFlight ?? MAX_IN_FLIGHT;
  const warn = opts.warn ?? ((line: string) => console.warn(line));
  const now = opts.now ?? Date.now;
  let inFlight = 0;
  let lastWarned = -Infinity;
  /** At most one line a minute, with the failure type only. */
  const notRecorded = (why: string) => {
    if (now() - lastWarned < 60_000) return;
    lastWarned = now();
    warn(`[fallback-events] not recorded: ${why}`);
  };
  const record = (input: FallbackInput): void => {
    try {
      const coll = sink();
      if (!coll) return;
      if (inFlight >= maxInFlight) return notRecorded('too many writes waiting');
      inFlight++;
      Promise.resolve()
        .then(() => coll.insertOne(toFallbackEvent(input)))
        .catch((err: unknown) => notRecorded((err as Error)?.name || 'error'))
        .finally(() => inFlight--);
    } catch (err) {
      notRecorded((err as Error)?.name || 'error');
    }
  };
  return { record, inFlight: () => inFlight };
}

let recorder: ReturnType<typeof createFallbackRecorder> | null = null;

/** server.ts, mongo mode: record into this collection from now on (null: stop recording). */
export function setFallbackSink(sink: Sink | null) {
  recorder = sink ? createFallbackRecorder(sink) : null;
}

/** Records one fallback. Returns at once and never throws. */
export function recordFallback(input: FallbackInput): void {
  try {
    recorder?.record(input);
  } catch {
    // never reaches the request
  }
}

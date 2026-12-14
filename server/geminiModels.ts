/**
 * Gemini model choice, time limits and the single-call wrapper, shared by server.ts and the offline
 * evals (so an eval that calls the agent directly uses exactly the server's models and limits).
 * Moved unchanged from server.ts.
 */
// Loads .env before the constants below read it (server.ts calls dotenv.config() only after its imports)
import 'dotenv/config';
import { ApiError, GenerateContentParameters, GenerateContentResponse, GoogleGenAI } from '@google/genai';

// Single place to set the Gemini model. Override with the GEMINI_MODEL env var.
// gemini-3.8-flash is listed but timed out (504) in testing on 2026-11-05; gemini-3.5-flash responds.
export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

// Backup model, tried once when the main model times out or is overloaded (429/503).
// gemini-3.5-flash-lite was the fastest reliable other flash model in testing on 2026-11-05.
export const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
export const GEMINI_FALLBACK_TIMEOUT_MS = Number(process.env.GEMINI_FALLBACK_TIMEOUT_MS) || 10000;

// Ask CareQ: each turn of its first model is cut off after this, so a stalled call leaves time for the
// backup inside the 15 s budget (flash-lite turns take 1–3 s; single calls stalled for 7–14 s in the
// 2026-11-08 debug runs).
export const ASK_TURN_TIMEOUT_MS = Number(process.env.GEMINI_ASK_TURN_TIMEOUT_MS) || 5000;

/**
 * Models per AI endpoint: GEMINI_MODEL_<ENDPOINT> (first) and GEMINI_BACKUP_MODEL_<ENDPOINT> (tried
 * once on timeout/429/503), e.g. GEMINI_MODEL_ASK_CAREQ, GEMINI_BACKUP_MODEL_PREPARE_APPLICATION.
 * Defaults: GEMINI_MODEL, then GEMINI_FALLBACK_MODEL; except the parent-facing endpoints where speed
 * matters, which start with the fast model and keep the main model as backup:
 *  - Ask CareQ runs 2–3 model turns inside 15 s (flash-lite answered correctly in ~2 s, 2026-11-07 eval);
 *  - Prepare with AI and follow-up drafts: gemini-3.5-flash timed out at 15 s on Prepare in the
 *    2026-11-08 eval (17.2 s with the backup); flash-lite produced the same checks.
 *  - Find search parsing: gemini-3.5-flash timed out (15 s) or was overloaded on 4 of 5 test searches
 *    on 2026-11-11; flash-lite parsed the same criteria in 1–7 s.
 * The centre-side policy readers keep the main model first, where quality matters more than speed.
 */
const FAST_FIRST = { primary: GEMINI_FALLBACK_MODEL, backup: GEMINI_MODEL };
const ENDPOINT_MODEL_DEFAULTS: Record<string, { primary: string; backup: string }> = {
  'parse-search': FAST_FIRST,
  'ask-careq': FAST_FIRST,
  'prepare-application': FAST_FIRST,
  'generate-message': FAST_FIRST,
};
export const modelsFor = (endpoint: string) => {
  const key = endpoint.toUpperCase().replace(/-/g, '_');
  const d = ENDPOINT_MODEL_DEFAULTS[endpoint] ?? { primary: GEMINI_MODEL, backup: GEMINI_FALLBACK_MODEL };
  return {
    primary: process.env[`GEMINI_MODEL_${key}`] || d.primary,
    backup: process.env[`GEMINI_BACKUP_MODEL_${key}`] || d.backup,
  };
};

export class GeminiTimeoutError extends Error {}

/** Errors worth retrying on the backup model: our timeout, rate limit, or overload. */
export const isRetryable = (err: unknown): boolean =>
  err instanceof GeminiTimeoutError ||
  (err instanceof ApiError && (err.status === 429 || err.status === 503));

export type GeminiParams = Omit<GenerateContentParameters, 'model'>;
export type CallModel = (label: string, model: string, params: GeminiParams, timeoutMs: number) => Promise<GenerateContentResponse>;

// Max time to wait for Gemini before using the non-AI fallback. Override with GEMINI_TIMEOUT_MS.
const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 15000;
/**
 * Per-endpoint first-model time limit: GEMINI_TIMEOUT_MS_<ENDPOINT> (e.g. GEMINI_TIMEOUT_MS_EXTRACT_POLICY_REQUIREMENTS).
 * The centre-side policy readers read long documents with the main model, so they get 30 s by default;
 * everything else keeps GEMINI_TIMEOUT_MS (15 s).
 */
const ENDPOINT_TIMEOUT_DEFAULTS: Record<string, number> = {
  'extract-policy-requirements': 30000,
  'extract-from-documents': 30000,
};
export const timeoutFor = (endpoint: string) =>
  Number(process.env[`GEMINI_TIMEOUT_MS_${endpoint.toUpperCase().replace(/-/g, '_')}`]) || ENDPOINT_TIMEOUT_DEFAULTS[endpoint] || GEMINI_TIMEOUT_MS;

// In-memory cache of successful Gemini answers, so repeated demo inputs answer instantly.
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
/** AI_CACHE=off: no response caching at all (Gemini calls and Ask CareQ answers), e.g. for npm run eval. */
export const AI_CACHE_OFF = process.env.AI_CACHE === 'off';

export type GeminiResult = { response: GenerateContentResponse; modelUsed: string };
/** One Gemini answer for an endpoint label: cache -> main model -> backup model (once) -> throw. */
export type Generate = (label: string, params: GeminiParams) => Promise<GeminiResult>;

/**
 * The model that failed last for an error createGenerate threw (for the fallback events). A WeakMap:
 * it never keeps an error alive, so entries go when the error is garbage-collected.
 */
const failedModels = new WeakMap<object, string>();
const noteFailedModel = (err: unknown, model: string) => {
  if (err && typeof err === 'object') failedModels.set(err, model);
  return err;
};
/** A Gemini failure as a fallback cause: timeout, HTTP <code> or error. */
export const geminiCause = (err: unknown): string =>
  err instanceof GeminiTimeoutError ? 'timeout' : err instanceof ApiError && typeof err.status === 'number' ? `HTTP ${err.status}` : 'error';
/** The model that failed last for this error, or null (not from createGenerate, or not an object). */
export const failedModelOf = (err: unknown): string | null =>
  err && typeof err === 'object' ? failedModels.get(err) ?? null : null;

/**
 * generateWithTimeout over one callModel, with its own response cache. Used by every single-call AI
 * endpoint in server.ts and by the Prepare graph; moved unchanged from server.ts. When it throws, the
 * caller uses its non-AI fallback.
 */
export function createGenerate(callModel: CallModel, cacheOff = AI_CACHE_OFF): Generate {
  const geminiCache = new Map<string, GeminiResult & { expiresAt: number }>();
  return async (label, params) => {
    const cacheKey = `${label}|${JSON.stringify(params)}`;
    const cached = cacheOff ? undefined : geminiCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      console.log(`[gemini] ${label}: cache hit (answered earlier by ${cached.modelUsed})`);
      return { response: cached.response, modelUsed: cached.modelUsed };
    }
    geminiCache.delete(cacheKey);

    const started = Date.now();
    const { primary, backup } = modelsFor(label);
    let response: GenerateContentResponse;
    let modelUsed = primary;
    let why = 'first model';
    try {
      response = await callModel(label, primary, params, timeoutFor(label));
    } catch (err) {
      if (!isRetryable(err)) throw noteFailedModel(err, primary);
      const status = err instanceof ApiError ? `HTTP ${err.status}` : 'timeout';
      console.warn(`[gemini] ${label}: ${primary} failed (${status}); retrying with ${backup}`);
      modelUsed = backup;
      why = `backup: ${primary} ${status}`;
      try {
        response = await callModel(label, backup, params, GEMINI_FALLBACK_TIMEOUT_MS);
      } catch (backupErr) {
        throw noteFailedModel(backupErr, backup);
      }
    }
    console.log(`[gemini] ${label}: answered by ${modelUsed} (${why}) in ${Date.now() - started}ms`);

    if (cacheOff) return { response, modelUsed };
    if (geminiCache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = geminiCache.keys().next().value;
      if (oldestKey !== undefined) geminiCache.delete(oldestKey);
    }
    geminiCache.set(cacheKey, { response, modelUsed, expiresAt: Date.now() + CACHE_TTL_MS });
    return { response, modelUsed };
  };
}

/** callModel for one shared client: one call to one model, cut off after timeoutMs. */
export const createCallModel = (ai: GoogleGenAI): CallModel => {
  // One call to one model, cut off after timeoutMs.
  const callModel = async (
    label: string,
    model: string,
    params: GeminiParams,
    timeoutMs: number
  ): Promise<GenerateContentResponse> => {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        console.warn(`[gemini] ${label}: ${model} timed out after ${timeoutMs}ms`);
        reject(new GeminiTimeoutError(`${model} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        ai.models.generateContent({
          ...params,
          model,
          config: { ...params.config, abortSignal: controller.signal },
        }),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  return callModel;
};

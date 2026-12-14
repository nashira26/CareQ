/**
 * What passes between the Prepare graph's steps, in two kinds of fields:
 *
 *  - SAVED (checkpointed, so a paused run survives restarts): IDs, statuses and the draft note only.
 *  - REQUEST-ONLY (UntrackedValueChannel: LangGraph never writes them to the checkpointer): the sanitised
 *    input (child's first name, age, care type, file names, requirements), Gemini's proposals, the
 *    checklist and the fields. They live for one HTTP request.
 *
 * The request body, and for a rewrite the input rebuilt from the database and the parent's request text,
 * come in through the run config (PrepareRunConfig), not the graph input or the resume value: LangGraph
 * saves both of those with the run.
 *
 * Kept OUT of state on purpose (passed to buildPrepareGraph instead, see PrepareDeps): the Gemini
 * call and the submit function. Steps can't change them, and they are never saved.
 */
import { Annotation, UntrackedValueChannel } from '@langchain/langgraph';
import type { GeminiParams, GeminiResult } from '../geminiModels';
import type { ChecklistItem, PrepareInput, PreparedField } from '../../src/lib/prepareApplication';

const replace = <T>(fallback: () => T) => Annotation<T>({ reducer: (_old, next) => next, default: fallback });
/** Never checkpointed: present only while the request that set it runs. */
const requestOnly = <T>(initial: () => T) => () => new UntrackedValueChannel<T>({ guard: false, initialValueFactory: initial });

/** The parent's answer at the pause, as saved: the action and the account IDs only (never the rewrite text). */
export type PrepareDecision = { action: 'approve' | 'rewrite' | 'cancel'; by: string };

export type PrepareOutcome = 'running' | 'submitted' | 'cancelled' | 'invalid input';

export const PrepareState = Annotation.Root({
  // ---------- Saved ----------
  /** The application being prepared; the thread ID is derived from it (prepareThreadId). */
  applicationId: replace<string>(() => ''),
  /** The account that owns the run (the parent who pressed Prepare with AI). */
  accountId: replace<string>(() => ''),
  matchMode: replace<'gemini' | 'skipped' | 'fallback'>(() => 'skipped'),
  /** The draft note (the only free text saved). */
  noteToCentre: replace<string>(() => ''),
  /** The model that wrote the note (null for the template). */
  modelUsed: replace<string | null>(() => null),
  /** Why a Gemini step used its fallback; reported as today's aiMode/fallbackReason. */
  fallbackReason: replace<'timeout' | 'error' | undefined>(() => undefined),
  /** Which Gemini step failed (match or draft): routes to fallback, which fills in that step's part. */
  failedStep: replace<'match' | 'draft' | undefined>(() => undefined),
  decision: replace<PrepareDecision | null>(() => null),
  outcome: replace<PrepareOutcome>(() => 'running'),

  // ---------- Request-only (never checkpointed) ----------
  /** Set by load (from the request body) or by pause for a rewrite (from the database). */
  input: requestOnly<PrepareInput | null>(() => null),
  /** Gemini's checklist proposals for the open requirements (before check); [] when match was skipped or failed. */
  proposals: requestOnly<unknown[]>(() => []),
  checklist: requestOnly<ChecklistItem[]>(() => []),
  fields: requestOnly<PreparedField[]>(() => []),
});
export type PrepareGraphState = typeof PrepareState.State;
export type PrepareGraphUpdate = typeof PrepareState.Update;

/** Passed in by the caller (server.ts, or a test with fakes). */
export interface PrepareDeps {
  /** server.ts's generateWithTimeout: same models, time limits, backup and cache as every AI endpoint. */
  generate: (label: string, params: GeminiParams) => Promise<GeminiResult>;
  /** Submits the parent's saved draft (src/lib/service.ts submitApplication, bound by the server). */
  submit: (applicationId: string, accountId: string) => Promise<void>;
}

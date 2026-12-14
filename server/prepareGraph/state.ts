/**
 * What passes between the Prepare graph's steps, and what the checkpointer saves for a paused run.
 * Only what the workflow needs: the sanitised PrepareInput (the same data Gemini sees today, file names
 * but never file contents), the prepared result, and the parent's last decision.
 *
 * Kept OUT of state on purpose (passed to buildPrepareGraph instead, see PrepareDeps): the Gemini
 * call and the submit function. Steps can't change them, and they are never saved.
 */
import { Annotation } from '@langchain/langgraph';
import type { GeminiParams, GeminiResult } from '../geminiModels';
import type { ChecklistItem, PrepareInput, PreparedField } from '../../src/lib/prepareApplication';

const replace = <T>(fallback: () => T) => Annotation<T>({ reducer: (_old, next) => next, default: fallback });

/** The parent's answer at the pause. `by` is the signed-in account that answered (set by the server, never the request body). */
export type PrepareDecision = { action: 'approve'; by: string } | { action: 'rewrite'; by: string; note: string } | { action: 'cancel' };

export type PrepareOutcome = 'running' | 'awaiting approval' | 'submitted' | 'cancelled' | 'invalid input';

export const PrepareState = Annotation.Root({
  /** The application being prepared; the thread ID is derived from it (prepareThreadId). */
  applicationId: replace<string>(() => ''),
  /** The account that owns the run (the parent who pressed Prepare with AI). */
  accountId: replace<string>(() => ''),
  /** The request body as received; load turns it into `input`. */
  raw: replace<unknown>(() => null),
  input: replace<PrepareInput | null>(() => null),
  /** Gemini's checklist proposals for the open requirements (before check); [] when match was skipped or failed. */
  proposals: replace<unknown[]>(() => []),
  matchMode: replace<'gemini' | 'skipped' | 'fallback'>(() => 'skipped'),
  checklist: replace<ChecklistItem[]>(() => []),
  fields: replace<PreparedField[]>(() => []),
  noteToCentre: replace<string>(() => ''),
  /** The model that wrote the note (null for the template). */
  modelUsed: replace<string | null>(() => null),
  /** Set when a Gemini step failed or timed out: routes to fallback, then reported as today. */
  fallbackReason: replace<'timeout' | 'error' | undefined>(() => undefined),
  /** Which Gemini step failed (match or draft), so fallback knows what to fill in. */
  failedStep: replace<'match' | 'draft' | undefined>(() => undefined),
  decision: replace<PrepareDecision | null>(() => null),
  outcome: replace<PrepareOutcome>(() => 'running'),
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

/**
 * PREPARE_FLOW=langgraph wiring: the MongoDB checkpointer, the start and resume handlers, and the switch.
 * With PREPARE_FLOW=custom (the default) none of this is created and /api/prepare-application works as before.
 *
 * Safety, in order, on every request:
 *  1. the signed-in parent owns the application (404 otherwise), and only then thread_id = prepare:<id>;
 *  2. `by` is the session's account ID, never anything from the body;
 *  3. one request per run at a time (409 while another is in progress), so two quick approves submit once;
 *  4. a finished run is deleted (deleteThread after submit and after cancel), so a later approve gets 404.
 * Logs carry statuses and failure types only, never parent or child text.
 */
import type { Request, Response } from 'express';
import type { MongoClient } from 'mongodb';
import { z } from 'zod';
import { MongoDBSaver } from '@langchain/langgraph-checkpoint-mongodb';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { buildPrepareInput, sanitizePrepareInput } from '../../src/lib/prepareApplication';
import type { Repo } from '../../src/lib/repo';
import type { AccountRecord } from '../../src/lib/world';
import { buildPrepareGraph, prepareRunState, prepareThreadId, resumePrepare, startPrepare, type PrepareGraph } from './graph';
import type { PrepareDeps } from './state';

// ---------- The switch ----------

/**
 * Which flow runs Prepare with AI: PREPARE_FLOW=custom (default: the single Gemini call in server.ts) or
 * langgraph (this graph; needs DATA_MODE=mongo). An unknown value is logged and ignored.
 */
export type PrepareFlow = 'custom' | 'langgraph';
export function prepareFlowName(value = process.env.PREPARE_FLOW): PrepareFlow {
  const v = value?.trim().toLowerCase();
  if (!v || v === 'custom') return 'custom';
  if (v === 'langgraph') return 'langgraph';
  console.warn(`[prepare-application] unknown PREPARE_FLOW="${value}"; using custom (valid: custom, langgraph)`);
  return 'custom';
}

// ---------- Saved progress ----------

/**
 * A paused run is kept for 7 days without activity, then MongoDB deletes it (TTL index on upserted_at).
 * The draft itself lives on the application (preparedDraft), so the run only holds "waiting for approval";
 * a week covers a parent coming back later in the week, and keeps the saved data short-lived.
 */
export const PREPARE_RUN_TTL_SECONDS = 7 * 24 * 60 * 60;
export const PREPARE_COLLECTIONS = { checkpoints: 'prepare_checkpoints', writes: 'prepare_checkpoint_writes' } as const;

export function createPrepareCheckpointer(client: MongoClient, dbName: string | undefined): MongoDBSaver {
  return new MongoDBSaver({
    client,
    dbName,
    checkpointCollectionName: PREPARE_COLLECTIONS.checkpoints,
    checkpointWritesCollectionName: PREPARE_COLLECTIONS.writes,
    ttl: PREPARE_RUN_TTL_SECONDS,
  });
}

// ---------- Handlers ----------

/** The resume body: approve, rewrite (with the parent's request, 1–200 characters) or cancel. Other keys are dropped. */
export const resumeBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('rewrite'), note: z.string().trim().min(1).max(200) }),
  z.object({ action: z.literal('cancel') }),
]);

export interface PrepareFlowDeps {
  graph: PrepareGraph;
  saver: Pick<BaseCheckpointSaver, 'deleteThread'>;
  /** null while the database isn't connected (503). */
  repo: () => Repo | null;
}

type Owned = { ok: true; app: NonNullable<Awaited<ReturnType<Repo['getApplication']>>> } | { ok: false; status: number; error: string };

const NOT_FOUND = { ok: false as const, status: 404, error: 'Application not found.' };

/** The signed-in parent's own application, or 404 (another family's, a centre account, or none). */
async function ownedApplication(repo: Repo, account: AccountRecord | undefined, applicationId: string): Promise<Owned> {
  if (!account || account.role !== 'parent' || !applicationId) return NOT_FOUND;
  const app = await repo.getApplication(applicationId);
  if (!app || app.parentAccountId !== account.id) return NOT_FOUND;
  return { ok: true, app };
}

const statusOf = (err: unknown) => {
  const s = (err as { status?: unknown })?.status;
  return typeof s === 'number' ? s : undefined;
};

export function prepareGraphHandlers(deps: PrepareFlowDeps) {
  /** Runs in progress in this server (Cloud Run is set to one instance): a second request for the same run gets 409. */
  const busy = new Set<string>();
  const unavailable = (res: Response) => res.status(503).json({ error: 'The database is not available right now. Please try again.' });
  const forget = (threadId: string) => deps.saver.deleteThread(threadId).catch(() => console.warn('[prepare-graph] could not delete a finished run'));

  /** POST /api/prepare-application with an applicationId (PREPARE_FLOW=langgraph): runs to the pause. */
  async function start(req: Request, res: Response) {
    const repo = deps.repo();
    if (!repo) return unavailable(res);
    const applicationId = typeof req.body?.applicationId === 'string' ? req.body.applicationId.slice(0, 120) : '';
    const account = res.locals.account as AccountRecord | undefined;
    const owned = await ownedApplication(repo, account, applicationId);
    if (!owned.ok) return res.status(owned.status).json({ error: owned.error });
    if (owned.app.status !== 'Draft') return res.status(409).json({ error: 'Only a draft application can be prepared.' });
    if (!sanitizePrepareInput(req.body)) {
      return res.status(400).json({ error: 'Child first name and at least one requirement are required.' });
    }

    const threadId = prepareThreadId(applicationId); // only after the ownership check
    if (busy.has(threadId)) return res.status(409).json({ error: 'This application is already being prepared.' });
    busy.add(threadId);
    try {
      await deps.saver.deleteThread(threadId); // "Prepare again" starts a fresh run
      const run = await startPrepare(deps.graph, { applicationId, accountId: account!.id, body: req.body });
      if (run.status !== 'awaiting approval') {
        await forget(threadId);
        return res.status(400).json({ error: 'Child first name and at least one requirement are required.' });
      }
      return res.json({ success: true, flow: 'langgraph', status: run.status, ...run.result });
    } catch (err) {
      await forget(threadId);
      console.warn(`[prepare-graph] start failed: ${statusOf(err) ?? (err as Error)?.name ?? 'error'}`);
      throw err;
    } finally {
      busy.delete(threadId);
    }
  }

  /** POST /api/prepare-application/:applicationId/resume: the parent's answer at the pause. */
  async function resume(req: Request, res: Response) {
    const repo = deps.repo();
    if (!repo) return unavailable(res);
    const body = resumeBodySchema.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: 'Invalid request.' });
    const applicationId = String(req.params.applicationId ?? '').slice(0, 120);
    const account = res.locals.account as AccountRecord | undefined;
    const owned = await ownedApplication(repo, account, applicationId);
    if (!owned.ok) return res.status(owned.status).json({ error: owned.error });

    const threadId = prepareThreadId(applicationId); // only after the ownership check
    if (busy.has(threadId)) return res.status(409).json({ error: 'This application is already being processed.' });
    busy.add(threadId);
    try {
      const saved = await prepareRunState(deps.graph, applicationId);
      if (saved === 'none') return res.status(404).json({ error: 'No AI preparation is waiting for approval for this application.' });
      if (saved === 'finished') {
        await forget(threadId);
        return res.status(409).json({ error: 'This preparation has already finished.' });
      }

      let rewrite: { input: NonNullable<ReturnType<typeof buildPrepareInput>>; note: string } | undefined;
      if (body.data.action === 'rewrite') {
        // The input is never saved with the run: rebuild it from the database, as the Apply tab builds it
        const centre = await repo.getCentre(owned.app.centreId);
        const input = centre ? buildPrepareInput(owned.app, centre, { name: account!.name }) : null;
        if (!input) return res.status(409).json({ error: 'This application can no longer be prepared.' });
        rewrite = { input, note: body.data.note };
      }

      const run = await resumePrepare(deps.graph, applicationId, { action: body.data.action, by: account!.id }, rewrite);
      if (run.status === 'awaiting approval') {
        if (body.data.action !== 'rewrite') return res.status(409).json({ error: 'This preparation is still waiting for approval.' });
        const { noteToCentre, aiMode, modelUsed, fallbackReason } = run.result;
        return res.json({ success: true, flow: 'langgraph', status: run.status, noteToCentre, aiMode, modelUsed, ...(fallbackReason ? { fallbackReason } : {}) });
      }
      await forget(threadId); // submitted or cancelled: nothing left to resume
      return res.json({ success: true, flow: 'langgraph', status: run.status });
    } catch (err) {
      // e.g. submit refused (no longer a draft): the run can't continue; the draft stays on the application
      await forget(threadId);
      const status = statusOf(err);
      console.warn(`[prepare-graph] resume failed: ${status ?? (err as Error)?.name ?? 'error'}`);
      if (status && status >= 400 && status < 500) {
        return res.status(409).json({ error: 'This application can no longer be submitted from this preparation.' });
      }
      throw err;
    } finally {
      busy.delete(threadId);
    }
  }

  /**
   * After the application was sent with the normal submit (the caller already checked the parent owns it):
   * deletes its run, if one is paused, so nothing unused is left (e.g. after a page refresh).
   */
  async function forgetRun(applicationId: string) {
    await forget(prepareThreadId(applicationId));
  }

  return { start, resume, forgetRun };
}

/**
 * The langgraph flow for server.ts: built once MongoDB is connected (first request), with setup() run
 * once (indexes and the TTL index). `deps` are server.ts's generateWithTimeout and the submit function.
 */
export function createPrepareGraphFlow(opts: {
  deps: PrepareDeps;
  mongo: () => { client: MongoClient | null; repo: Repo | null };
  dbName: string | undefined;
}) {
  let ready: Promise<ReturnType<typeof prepareGraphHandlers>> | null = null;
  const handlers = async () => {
    const { client } = opts.mongo();
    if (!client) return null;
    ready ??= (async () => {
      const saver = createPrepareCheckpointer(client, opts.dbName);
      const errors = await saver.setup();
      if (errors.length) console.warn(`[prepare-graph] checkpointer setup: ${errors.length} index error(s)`);
      return prepareGraphHandlers({ graph: buildPrepareGraph(opts.deps, saver), saver, repo: () => opts.mongo().repo });
    })();
    return ready;
  };
  const dbUnavailable = (res: Response) => res.status(503).json({ error: 'The database is not available right now. Please try again.' });
  return {
    start: async (req: Request, res: Response) => {
      const h = await handlers();
      return h ? h.start(req, res) : dbUnavailable(res);
    },
    resume: async (req: Request, res: Response) => {
      const h = await handlers();
      return h ? h.resume(req, res) : dbUnavailable(res);
    },
    /** Never throws: the application is already submitted, and the run would expire anyway. */
    forgetRun: async (applicationId: string) => {
      try {
        const h = await handlers();
        if (h) await h.forgetRun(applicationId);
      } catch {
        console.warn('[prepare-graph] could not delete a finished run');
      }
    },
  };
}

import React, { useState } from 'react';
import { Loader2, Quote, FileCheck2, AlertTriangle, PenLine } from 'lucide-react';
import { Application, Centre, ParentProfile } from '../../data/mockData';
import { AiFallbackNote, AiNotice } from '../ui/CareUI';
import { aiPost, isUserFacingAiError } from '../../lib/aiFetch';
import {
  CHECKLIST_STATUSES,
  ChecklistStatus,
  PreparedDraft,
  RULE_ONLY_STATUSES,
  buildPrepareInput,
  computeMissingItems,
  mergePrepared,
  prepareFallback,
} from '../../lib/prepareApplication';
import { DUE_LATER_LABEL } from '../../lib/checklist';
import type { PrepareFlow } from '../../lib/store';

const STATUS_STYLE: Record<ChecklistStatus, string> = {
  ready: 'bg-cq-sage text-cq-sage-ink border-cq-sage-line',
  missing: 'bg-cq-cream-amber text-cq-amber-ink border-cq-sand-line-2',
  'needs parent check': 'bg-cq-lilac text-cq-lilac-ink-2 border-cq-lilac-line-2',
  'not applicable': 'bg-stone text-ink-muted border-cq-line',
  'due later': 'bg-cq-sand-50 text-cq-sand-ink border-cq-sand-line',
};
const STATUS_LABEL: Record<ChecklistStatus, string> = {
  ready: 'Ready',
  missing: 'Missing',
  'needs parent check': 'Needs parent check',
  'not applicable': 'Not applicable',
  'due later': DUE_LATER_LABEL,
};

// buildPrepareInput (what is sent to the server) lives in src/lib/prepareApplication.ts, shared with the server's rewrite step
export { buildPrepareInput };

interface Props {
  app: Application;
  centre: Centre;
  parentProfile: ParentProfile;
  draft: PreparedDraft | undefined;
  onChange: (draft: PreparedDraft) => void;
  /** langgraph only (PREPARE_FLOW): the request names the application, and the server pauses for approval. */
  prepareFlow?: PrepareFlow;
  /** langgraph only: whether the server's preparation is now paused, waiting for the parent's approval. */
  onAwaitingApproval?: (waiting: boolean) => void;
  /** The send button's label, for the note under the draft (default "Approve and send"). */
  sendLabel?: string;
}

/** The prepare response: the draft, plus the run's status when the langgraph flow answered. */
type PrepareResponse = Omit<PreparedDraft, 'noteEditedByParent'> & { flow?: string; status?: string };

export const PreparedApplicationPanel: React.FC<Props> = ({
  app,
  centre,
  parentProfile,
  draft,
  onChange,
  prepareFlow = 'custom',
  onAwaitingApproval,
  sendLabel = 'Approve and send',
}) => {
  const [loading, setLoading] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const handlePrepare = async () => {
    const input = buildPrepareInput(app, centre, parentProfile);
    setLoading(true);
    let next: PreparedDraft;
    setAiNotice(null);
    // langgraph: the server checks the parent owns this application, then saves the run's progress under it
    const body = prepareFlow === 'langgraph' ? { ...input, applicationId: app.id } : input;
    const result = await aiPost<PrepareResponse>('/api/prepare-application', body);
    onAwaitingApproval?.(result.ok && result.data.flow === 'langgraph' && result.data.status === 'awaiting approval');
    if (result.ok && Array.isArray(result.data.checklist)) {
      const data = result.data;
      next = {
        fields: data.fields,
        checklist: data.checklist,
        missingItems: data.missingItems,
        noteToCentre: data.noteToCentre ?? '',
        aiMode: data.aiMode,
        modelUsed: data.modelUsed ?? null,
      };
    } else {
      // Rate-limited, signed out or unreachable: the same rules, in the browser
      next = { ...prepareFallback(input), aiMode: 'fallback', modelUsed: null };
      if (!result.ok && isUserFacingAiError(result.status)) setAiNotice(result.message);
    }
    setLoading(false);
    // Re-running never overwrites what the parent typed or chose
    onChange(mergePrepared(draft, next));
  };

  const update = (patch: Partial<PreparedDraft>) => {
    if (!draft) return;
    const merged = { ...draft, ...patch };
    onChange({ ...merged, missingItems: computeMissingItems(merged.fields, merged.checklist) });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handlePrepare}
          disabled={loading}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-cq-brand text-cq-brand bg-white hover:bg-cq-brand/5 text-sm font-semibold disabled:opacity-50 cursor-pointer"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <PenLine className="w-4 h-4" aria-hidden="true" />}
          {draft ? 'Prepare again with AI' : 'Prepare with AI'}
        </button>
        {loading ? (
          <span className="text-xs text-cq-muted">Reading {centre.name}&apos;s requirements…</span>
        ) : (
          !draft && (
            <span className="text-xs text-cq-soft">
              Fills in what CareQ already knows and checks your documents against {centre.name}&apos;s requirements.
            </span>
          )
        )}
      </div>

      {draft && (
        <section aria-label="AI draft" className="rounded-2xl border border-cq-sand-line bg-cq-surface-cream p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-sm font-bold text-cq-ink flex items-center gap-2">
              <PenLine className="w-4 h-4 text-brand" aria-hidden="true" /> AI draft — review before sending
            </h5>
          </div>
          <AiFallbackNote aiMode={draft.aiMode} />
          <AiNotice message={aiNotice} />

          {/* Fields */}
          <div>
            <p className="text-xs font-semibold text-cq-muted mb-2">Application details</p>
            <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2.5">
              {draft.fields.map((f, i) => (
                <div key={f.label} className="flex flex-col gap-0.5">
                  <dt className="text-xs text-cq-soft">
                    {f.label}
                    <span className="ml-1 text-xs">· {f.source}</span>
                  </dt>
                  <dd>
                    {f.source === 'parent to provide' ? (
                      <input
                        type="text"
                        value={f.value}
                        aria-label={f.label}
                        placeholder="Parent to provide"
                        onChange={(e) =>
                          update({
                            fields: draft.fields.map((x, j) => (j === i ? { ...x, value: e.target.value, editedByParent: true } : x)),
                          })
                        }
                        className="w-full rounded-lg border border-cq-sand-line-2 bg-cq-cream-amber px-2.5 py-1.5 text-sm text-cq-ink placeholder-cq-sand-500b focus:outline-hidden focus:ring-2 focus:ring-cq-sand-line"
                      />
                    ) : (
                      <span className="text-sm font-semibold text-cq-ink">{f.value}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Checklist */}
          <div>
            <p className="text-xs font-semibold text-cq-muted mb-2">
              Checklist from {centre.name}&apos;s policy
            </p>
            <ul className="space-y-2.5">
              {draft.checklist.map((c, i) => (
                <li key={c.requirement} className="rounded-xl border border-cq-line bg-white p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-cq-ink">{c.requirement}</span>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-semibold border px-2 py-0.5 rounded-full ${STATUS_STYLE[c.status]}`}>
                        {STATUS_LABEL[c.status]}
                        {c.setBy === 'parent' ? ' · your choice' : ''}
                      </span>
                      {/* N/A and due later are changed on the checklist above (or by the centre), not here */}
                      {!RULE_ONLY_STATUSES.includes(c.status) && (
                      <select
                        aria-label={`Change status for ${c.requirement}`}
                        value={c.status}
                        onChange={(e) =>
                          update({
                            checklist: draft.checklist.map((x, j) =>
                              j === i ? { ...x, status: e.target.value as ChecklistStatus, setBy: 'parent' } : x
                            ),
                          })
                        }
                        className="rounded-md border border-cq-line bg-white px-1.5 py-0.5 text-xs text-cq-muted"
                      >
                        {CHECKLIST_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABEL[s]}
                          </option>
                        ))}
                      </select>
                      )}
                    </div>
                  </div>
                  {c.matchedDocument && c.status === 'needs parent check' ? (
                    // The file name may fit more than one requirement: the parent decides
                    <p className="text-xs text-cq-lilac-ink-2 flex items-center gap-1">
                      <FileCheck2 className="w-3.5 h-3.5" /> Possible match: {c.matchedDocument}
                    </p>
                  ) : (
                    c.matchedDocument && (
                      <p className="text-xs text-cq-sage-ink flex items-center gap-1">
                        <FileCheck2 className="w-3.5 h-3.5" /> Matched document: {c.matchedDocument}
                      </p>
                    )
                  )}
                  {c.status === 'needs parent check' && (
                    <label className="flex items-center gap-2 text-xs text-cq-lilac-ink-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(c.parentConfirmed)}
                        onChange={(e) =>
                          update({
                            checklist: draft.checklist.map((x, j) => (j === i ? { ...x, parentConfirmed: e.target.checked } : x)),
                          })
                        }
                      />
                      {c.matchedDocument
                        ? `I confirm ${c.matchedDocument} is for this item`
                        : <>I confirm this applies to us (CareQ can&apos;t check this)</>}
                    </label>
                  )}
                  <blockquote className="flex gap-2 border-l-2 border-cq-sage-line-2 pl-2.5 text-xs italic text-cq-muted">
                    <Quote className="w-3 h-3 shrink-0 mt-0.5 text-cq-sage-accent" />
                    <span>
                      “{c.sourceSentence}”
                      {(c.citation || centre.requirementCitations?.[c.requirement]) && (
                        <span className="not-italic text-cq-soft"> From {c.citation || centre.requirementCitations![c.requirement]}</span>
                      )}
                      {c.sourceUrl && (
                        <>
                          {' · '}
                          <a href={c.sourceUrl} target="_blank" rel="noreferrer" className="not-italic font-semibold text-cq-brand hover:underline">
                            Source
                          </a>
                        </>
                      )}
                    </span>
                  </blockquote>
                </li>
              ))}
            </ul>
          </div>

          {draft.missingItems.length > 0 && (
            <div className="rounded-xl bg-cq-cream-amber/60 border border-cq-sand-line-2 p-3">
              <p className="text-xs font-semibold text-cq-amber-ink flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" /> Still to do
              </p>
              <ul className="mt-1 text-xs text-cq-sand-ink list-disc pl-5 space-y-0.5">
                {draft.missingItems.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Note */}
          <div>
            <label htmlFor={`note-${app.id}`} className="text-xs font-semibold text-cq-muted">
              Note to {centre.name} (optional)
            </label>
            <textarea
              id={`note-${app.id}`}
              rows={3}
              value={draft.noteToCentre}
              onChange={(e) => update({ noteToCentre: e.target.value, noteEditedByParent: true })}
              className="mt-1 w-full rounded-xl border border-cq-line bg-white p-2.5 text-sm text-cq-ink focus:outline-hidden focus:ring-2 focus:ring-cq-sage-line"
            />
          </div>
          <p className="text-xs text-cq-soft">Nothing is sent until you press “{sendLabel}” and confirm.</p>
        </section>
      )}
    </div>
  );
};

/**
 * AI-prepared applications (partner centres only): shared types, input/output guardrails and the
 * rule-based fallback. Used by server.ts (/api/prepare-application), the Apply tab and unit tests.
 *
 * Guardrails applied to every result, AI or not:
 *  - The four profile fields (child name, age, care type, start date) are built in code from the
 *    family profile; the model can only ADD fields, and those are always "parent to provide".
 *  - The checklist has exactly the centre's requirements, in order, with the centre's own source
 *    sentences. "ready" needs a real uploaded document; condition-type requirements (e.g. catchment)
 *    are always "needs parent check" — CareQ never verifies them itself.
 *  - Items the parent already settled follow the shared rule in src/lib/checklist.ts, never the model:
 *    marked done -> "ready", marked Not applicable -> "not applicable", due once a space is confirmed ->
 *    "due later". Neither of the last two counts as missing.
 *  - missingItems is recomputed from the checklist and fields; the note is capped at 80 words.
 */

import { DUE_LATER_LABEL, canBeNotApplicable, requirementState } from './checklist';
import type { Application, Centre, ParentProfile } from '../data/mockData';

export type FieldSource = 'family profile' | 'parent to provide';
/** "not applicable" and "due later" are set by rules only (from the parent's own checklist and the centre's settings). */
export type ChecklistStatus = 'ready' | 'missing' | 'needs parent check' | 'not applicable' | 'due later';
/** The statuses the model may propose and the parent may pick in the draft. */
export const CHECKLIST_STATUSES: ChecklistStatus[] = ['ready', 'missing', 'needs parent check'];
/** Statuses that come from rules only: no dropdown, and the model can never set or override them. */
export const RULE_ONLY_STATUSES: ChecklistStatus[] = ['not applicable', 'due later'];
export const NOT_PROVIDED = 'Not provided by parent';

export interface PreparedField {
  label: string;
  value: string;
  source: FieldSource;
  editedByParent?: boolean;
}

export interface ChecklistItem {
  requirement: string;
  sourceSentence: string;
  status: ChecklistStatus;
  /** ready: the uploaded file. needs parent check: a file whose name may fit, for the parent to confirm. */
  matchedDocument?: string;
  /** Where the requirement comes from, e.g. "Parent Handbook (March 2026), PDF p.13" (from the centre's confirmed data, never the model). */
  citation?: string;
  /** Link to the source document, when it has one. */
  sourceUrl?: string;
  setBy: 'ai' | 'rules' | 'parent';
  parentConfirmed?: boolean; // only meaningful for "needs parent check"
}

export interface PrepareInput {
  centreName: string;
  parentFirstName: string;
  childFirstName: string;
  childAgeMonths: number;
  careType: string;
  preferredStartDate: string;
  parentNotes: string;
  documents: { fileName: string; attachedTo: string }[];
  requirements: { requirement: string; sourceSentence: string; citation?: string; sourceUrl?: string }[];
  /** Requirements the parent marked done without attaching a file (src/lib/checklist.ts: ready). */
  completed?: string[];
  /** "If applicable" requirements the parent marked Not applicable. */
  notApplicable?: string[];
  /** Requirements due only once a space is confirmed (no offer yet). */
  dueLater?: string[];
}

/** What Gemini sees: the input without the rule-only lists (the rules decide those items, not the model). */
export function forModel(input: PrepareInput): Omit<PrepareInput, 'completed' | 'notApplicable' | 'dueLater'> {
  const { completed: _c, notApplicable: _n, dueLater: _d, ...rest } = input;
  return rest;
}

export interface PrepareResult {
  fields: PreparedField[];
  checklist: ChecklistItem[];
  missingItems: string[];
  noteToCentre: string;
}

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const firstName = (v: unknown) => clip(v, 60).split(/\s+/)[0] ?? '';

/** Keeps only the allowed fields (no email, date of birth or anything else) and bounds sizes. */
export function sanitizePrepareInput(raw: unknown): PrepareInput | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const requirements = (Array.isArray(r.requirements) ? r.requirements : [])
    .map((q: any) => {
      const citation = clip(q?.citation, 240);
      const sourceUrl = clip(q?.sourceUrl, 500);
      return {
        requirement: clip(q?.requirement, 120),
        sourceSentence: clip(q?.sourceSentence, 400),
        ...(citation ? { citation } : {}),
        ...(/^https?:\/\//i.test(sourceUrl) ? { sourceUrl } : {}),
      };
    })
    .filter((q) => q.requirement)
    .slice(0, 20);
  const childFirstName = firstName(r.childFirstName);
  if (!requirements.length || !childFirstName) return null;
  const age = Number(r.childAgeMonths);
  // Only names from the requirement list; Not applicable only for "if applicable" items
  const names = new Set(requirements.map((q) => q.requirement));
  const listOf = (v: unknown, allowed: (name: string) => boolean = () => true) =>
    [...new Set((Array.isArray(v) ? v : []).map((x) => clip(x, 120)))].filter((n) => names.has(n) && allowed(n));
  return {
    centreName: clip(r.centreName, 120),
    parentFirstName: firstName(r.parentFirstName),
    childFirstName,
    childAgeMonths: Number.isFinite(age) && age >= 0 && age <= 144 ? Math.round(age) : 0,
    careType: clip(r.careType, 40),
    preferredStartDate: clip(r.preferredStartDate, 40),
    parentNotes: clip(r.parentNotes, 500),
    documents: (Array.isArray(r.documents) ? r.documents : [])
      .map((d: any) => ({ fileName: clip(d?.fileName, 120), attachedTo: clip(d?.attachedTo, 120) }))
      .filter((d) => d.fileName)
      .slice(0, 30),
    requirements,
    completed: listOf(r.completed),
    notApplicable: listOf(r.notApplicable, canBeNotApplicable),
    dueLater: listOf(r.dueLater),
  };
}

/**
 * Only these fields are sent to the server (no email, no date of birth). Used by the Apply tab, and by the
 * server to rebuild the input for a LangGraph rewrite (the input is never saved with the run).
 */
export function buildPrepareInput(app: Application, centre: Centre, profile: Pick<ParentProfile, 'name'>): PrepareInput {
  // Items the parent already settled, by the same rule as the Apply tab (src/lib/checklist.ts)
  const inState = (state: ReturnType<typeof requirementState>) =>
    centre.requirements.filter((r) => requirementState(app, centre, r) === state);
  return sanitizePrepareInput({
    centreName: centre.name,
    parentFirstName: profile.name.split(/\s+/)[0],
    childFirstName: app.childName.split(/\s+/)[0],
    childAgeMonths: app.childAgeMonths,
    careType: app.careType,
    preferredStartDate: app.preferredStartDate,
    parentNotes: app.parentNotes ?? '',
    documents: Object.entries(app.uploadedDocuments ?? {}).map(([attachedTo, d]) => ({ fileName: d.fileName, attachedTo })),
    // Confirmed requirements with their quotes, page and link (the checklist shows where each comes from)
    requirements: centre.requirements.map((requirement) => ({
      requirement,
      sourceSentence: centre.requirementSources?.[requirement] ?? 'No source sentence recorded by the centre.',
      citation: centre.requirementCitations?.[requirement],
      sourceUrl: centre.requirementSourceUrls?.[requirement] ?? (centre.requirementCitations?.[requirement] ? centre.requirementsExtractedFrom?.sourceUrl : undefined),
    })),
    // Marked done without a file (an attached file is already in documents)
    completed: inState('ready').filter((r) => !app.uploadedDocuments?.[r]),
    notApplicable: inState('not-applicable'),
    dueLater: inState('due-later'),
  })!;
}

/** The four profile fields, straight from the family profile (never from the model). */
export function profileFields(input: PrepareInput): PreparedField[] {
  const f = (label: string, value: string): PreparedField =>
    value ? { label, value, source: 'family profile' } : { label, value: '', source: 'parent to provide' };
  return [
    f('Child name', input.childFirstName),
    f('Child age', input.childAgeMonths ? `${input.childAgeMonths} months` : ''),
    f('Care type', input.careType),
    f('Preferred start date', input.preferredStartDate),
  ];
}

// ---------- Rules ----------

const DOCUMENT_WORDS = /\b(certificate|record|records|card|form|proof|copy|questionnaire|assessment|summary|sheet|agreement|consent|authori[sz]ation|history|passport|letter)\b/i;
const CONDITION_WORDS = /\b(must (?:live|reside|be)|eligib\w*|resident of|residence in|reside in|catchment|toilet[\s-]?trained|toilet)\b/i;

/** A condition the app can't verify (e.g. catchment, toilet trained), as opposed to a document. */
export const isConditionRequirement = (requirement: string) =>
  CONDITION_WORDS.test(requirement) && !DOCUMENT_WORDS.test(requirement.replace(/\bresidence\b/i, ''));

// Words that mean the same thing in requirement titles and file names.
const SYNONYMS: string[][] = [
  ['birth', 'certificate', 'passport', 'age'],
  ['immunization', 'immunisation', 'ispa', 'vaccine', 'vaccines', 'vaccination', 'yellow'],
  ['residency', 'residence', 'address', 'hydro', 'utility', 'lease', 'bill'],
  ['emergency', 'contact'],
  ['medical', 'health', 'physician', 'doctor'],
  ['allergy', 'allergies', 'dietary', 'diet'],
  ['consent', 'authorization', 'authorisation', 'agreement'],
  ['developmental', 'development'],
  ['questionnaire', 'intake'],
  ['schedule', 'family'],
];
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 2);
const groupsOf = (s: string) => {
  const t = new Set(tokens(s));
  return new Set(SYNONYMS.map((g, i) => (g.some((w) => t.has(w)) ? i : -1)).filter((i) => i >= 0));
};

/** Every topic of the requirement appears in the file name (e.g. "immunization"); no topic, no match. */
const namesTopicsOf = (requirement: string, fileName: string) => {
  const want = groupsOf(requirement);
  const have = groupsOf(fileName);
  return want.size > 0 && [...want].every((g) => have.has(g));
};

/**
 * A file for one requirement, without the model. clear: the parent attached it to this requirement, or
 * its name fits this requirement and no other in `requirements` (the centre's list). A name that also
 * fits another requirement is not clear (the item becomes "needs parent check"). A file the parent
 * attached to a different requirement is never matched by name.
 */
export function documentMatch(
  requirement: string,
  documents: PrepareInput['documents'],
  requirements: string[] = [requirement]
): { fileName: string; clear: boolean } | undefined {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const attached = documents.find((d) => same(d.attachedTo, requirement));
  if (attached) return { fileName: attached.fileName, clear: true };
  const candidates = documents.filter((d) => !d.attachedTo && namesTopicsOf(requirement, d.fileName));
  const others = requirements.filter((r) => !same(r, requirement));
  const clear = candidates.find((d) => !others.some((r) => namesTopicsOf(r, d.fileName)));
  if (clear) return { fileName: clear.fileName, clear: true };
  return candidates[0] ? { fileName: candidates[0].fileName, clear: false } : undefined;
}

/** The file that clearly belongs to a requirement (see documentMatch), if any. */
export function matchDocument(requirement: string, documents: PrepareInput['documents'], requirements: string[] = [requirement]): string | undefined {
  const m = documentMatch(requirement, documents, requirements);
  return m?.clear ? m.fileName : undefined;
}

/**
 * The item when a rule decides it, in the same order as requirementState in src/lib/checklist.ts:
 * an attached document or marked done -> ready; Not applicable; due later; a condition -> parent check.
 * null when the requirement is still open (keyword match in the fallback, or the model, decides).
 */
export function ruleItem(input: PrepareInput, requirement: string, sourceSentence: string): ChecklistItem | null {
  const item = (status: ChecklistStatus, matchedDocument?: string): ChecklistItem => ({
    requirement,
    sourceSentence,
    status,
    ...(matchedDocument ? { matchedDocument } : {}),
    setBy: 'rules',
  });
  const attached = input.documents.find((d) => d.attachedTo.toLowerCase() === requirement.toLowerCase());
  if (attached) return item('ready', attached.fileName);
  if (input.completed?.includes(requirement)) return item('ready');
  if (input.notApplicable?.includes(requirement)) return item('not applicable');
  if (input.dueLater?.includes(requirement)) return item('due later');
  if (isConditionRequirement(requirement)) return item('needs parent check');
  return null;
}

const wordCap = (s: string, max: number) => {
  const words = s.trim().split(/\s+/).filter(Boolean);
  return words.length <= max ? words.join(' ') : `${words.slice(0, max).join(' ')}…`;
};

export function computeMissingItems(fields: PreparedField[], checklist: ChecklistItem[]): string[] {
  return [
    ...checklist.filter((c) => c.status === 'missing').map((c) => `Upload: ${c.requirement}`),
    ...checklist
      .filter((c) => c.status === 'needs parent check' && !c.parentConfirmed)
      .map((c) => `Confirm: ${c.requirement}`),
    ...fields.filter((f) => f.source === 'parent to provide' && !f.value.trim()).map((f) => `Provide: ${f.label}`),
  ];
}

export function templateNote(input: PrepareInput): string {
  const docs = input.documents.length;
  return wordCap(
    `Hello ${input.centreName || 'team'}, I'm applying for my child ${input.childFirstName}` +
      `${input.childAgeMonths ? ` (${input.childAgeMonths} months)` : ''}` +
      `${input.careType ? ` for ${input.careType.toLowerCase()} care` : ''}` +
      `${input.preferredStartDate ? ` starting ${input.preferredStartDate}` : ''}. ` +
      `${docs ? `I have attached the documents I have so far` : 'I will send the required documents'} and will follow up on anything still missing. ` +
      `Thank you${input.parentFirstName ? `, ${input.parentFirstName}` : ''}.`,
    80
  );
}

/** Each item keeps its requirement's citation and link from the centre's confirmed data (never from the model). */
export function withCitations(input: PrepareInput, checklist: ChecklistItem[]): ChecklistItem[] {
  return checklist.map((c, i) => {
    const q = input.requirements[i];
    return q && q.requirement === c.requirement
      ? { ...c, ...(q.citation ? { citation: q.citation } : {}), ...(q.sourceUrl ? { sourceUrl: q.sourceUrl } : {}) }
      : c;
  });
}

/** Rule-based preparation (used when Gemini is unavailable). */
export function prepareFallback(input: PrepareInput): PrepareResult {
  const checklist: ChecklistItem[] = input.requirements.map(({ requirement, sourceSentence }) => {
    const ruled = ruleItem(input, requirement, sourceSentence);
    if (ruled) return ruled;
    // "ready" only for a clear match; a file name that fits more than one requirement is left to the parent
    const doc = documentMatch(requirement, input.documents, input.requirements.map((r) => r.requirement));
    if (doc?.clear) return { requirement, sourceSentence, status: 'ready', matchedDocument: doc.fileName, setBy: 'rules' };
    if (doc) return { requirement, sourceSentence, status: 'needs parent check', matchedDocument: doc.fileName, setBy: 'rules' };
    return { requirement, sourceSentence, status: 'missing', setBy: 'rules' };
  });
  const fields = profileFields(input);
  return { fields, checklist: withCitations(input, checklist), missingItems: computeMissingItems(fields, checklist), noteToCentre: templateNote(input) };
}

/**
 * The note is the parent's own voice: it must say "I"/"my", and must not describe the parent in the
 * third person ("Priya is applying…", "Priya Patel would like…"). Otherwise the template is used.
 */
export function isFirstPerson(note: string, parentFirstName: string): boolean {
  if (!/\b(I|I'm|I am|I've|I'd|my|My)\b/.test(note)) return false;
  if (/\bthe parent\b/i.test(note)) return false;
  const name = parentFirstName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!name) return true;
  return !new RegExp(`\\b${name}(\\s+\\w+)?\\s+(is|would|has|wants|will|needs)\\b`, 'i').test(note);
}

export const FORBIDDEN_NOTE = /\b(priority|prioriti[sz]e|other famil|rank|ranking|queue position|waitlist position|jump)\b/i;

/**
 * The checklist from the model's proposals, with every guardrail: exactly the input requirements, in
 * order; settled items and conditions from the rules; "ready" only with a real uploaded document.
 */
export function finalizeChecklist(input: PrepareInput, rawChecklist: unknown): ChecklistItem[] {
  const rules = prepareFallback(input);
  const modelItems: any[] = Array.isArray(rawChecklist) ? rawChecklist : [];
  const uploaded = new Map(input.documents.map((d) => [d.fileName.toLowerCase(), d.fileName]));

  const checklist: ChecklistItem[] = input.requirements.map(({ requirement, sourceSentence }, i) => {
    const ruled = rules.checklist[i];
    // Settled items (attached, done, N/A, due later) and conditions are never decided by the model.
    const fixed = ruleItem(input, requirement, sourceSentence);
    if (fixed) return fixed;

    const m = modelItems.find((x) => typeof x?.requirement === 'string' && x.requirement.trim().toLowerCase() === requirement.toLowerCase());
    let status: ChecklistStatus = CHECKLIST_STATUSES.includes(m?.status) ? m.status : ruled.status;
    // A requirement that names a document (proof, card, form…) is uploaded, not a condition to confirm
    if (status === 'needs parent check' && DOCUMENT_WORDS.test(requirement)) status = 'missing';
    if (status === 'ready') {
      const doc = typeof m?.matchedDocument === 'string' ? uploaded.get(m.matchedDocument.trim().toLowerCase()) : undefined;
      // "ready" only with a real uploaded document; otherwise missing
      return doc
        ? { requirement, sourceSentence, status: 'ready', matchedDocument: doc, setBy: 'ai' }
        : { requirement, sourceSentence, status: 'missing', setBy: 'ai' };
    }
    return { requirement, sourceSentence, status, setBy: 'ai' };
  });
  return withCitations(input, checklist);
}

/** Fields: profile fields from code + extra labels from the model, always "parent to provide". */
export function finalizeFields(input: PrepareInput, rawFields: unknown): PreparedField[] {
  const fields = profileFields(input);
  // Requirements are documents in the checklist, not fields to type in (compared loosely:
  // "Family information and schedule" == "Family Information & Schedule Sheet")
  const fieldKey = (s: string) =>
    s
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\b(sheet|form|card|record|records|document|copy|details|the|of|and)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const seen = new Set([...fields.map((f) => fieldKey(f.label)), ...input.requirements.map((q) => fieldKey(q.requirement))]);
  for (const f of Array.isArray(rawFields) ? rawFields : []) {
    const label = clip(f?.label, 60);
    if (!label || seen.has(fieldKey(label)) || /^(child|age|care type|start|preferred start)/i.test(label)) continue;
    seen.add(fieldKey(label));
    fields.push({ label, value: '', source: 'parent to provide' });
    if (fields.length >= 12) break;
  }
  return fields;
}

/** The note: first person, no forbidden words, max 80 words; otherwise the template. */
export function finalizeNote(input: PrepareInput, rawNote: unknown): string {
  const note = clip(rawNote, 1200);
  return note && !FORBIDDEN_NOTE.test(note) && isFirstPerson(note, input.parentFirstName) ? wordCap(note, 80) : templateNote(input);
}

/** Applies every guardrail to model output; anything invalid falls back to the rules. */
export function finalizePrepared(input: PrepareInput, raw: unknown): PrepareResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const checklist = finalizeChecklist(input, r.checklist);
  const fields = finalizeFields(input, r.fields);
  return { fields, checklist, missingItems: computeMissingItems(fields, checklist), noteToCentre: finalizeNote(input, r.noteToCentre) };
}

// ---------- Re-running never overwrites what the parent changed ----------

export interface PreparedDraft extends PrepareResult {
  noteEditedByParent?: boolean;
  aiMode: 'gemini' | 'fallback';
  modelUsed: string | null;
}

export function mergePrepared(previous: PreparedDraft | undefined, next: PreparedDraft): PreparedDraft {
  if (!previous) return next;
  const prevFields = new Map(previous.fields.map((f) => [f.label.toLowerCase(), f]));
  const fields = next.fields.map((f) => {
    const p = prevFields.get(f.label.toLowerCase());
    return p?.editedByParent ? p : f;
  });
  // Keep parent-added/edited fields the new run no longer lists
  previous.fields.forEach((p) => {
    if (p.editedByParent && !fields.some((f) => f.label.toLowerCase() === p.label.toLowerCase())) fields.push(p);
  });
  const prevItems = new Map(previous.checklist.map((c) => [c.requirement.toLowerCase(), c]));
  const checklist = next.checklist.map((c) => {
    const p = prevItems.get(c.requirement.toLowerCase());
    // Not applicable / due later come from the parent's checklist and the centre: newer than an old draft choice
    if (!p || RULE_ONLY_STATUSES.includes(c.status)) return c;
    if (p.setBy === 'parent') return { ...c, status: p.status, setBy: 'parent' as const, parentConfirmed: p.parentConfirmed };
    return p.parentConfirmed ? { ...c, parentConfirmed: true } : c;
  });
  return {
    ...next,
    fields,
    checklist,
    noteToCentre: previous.noteEditedByParent ? previous.noteToCentre : next.noteToCentre,
    noteEditedByParent: previous.noteEditedByParent,
    missingItems: computeMissingItems(fields, checklist),
  };
}

/** How the centre sees each checklist status (and who set it). */
export function centreStatusLabel(item: ChecklistItem): string {
  if (item.status === 'ready') {
    // "ready" without a file is only ever the parent's own mark (the rules and the model need a document)
    return item.matchedDocument ? 'Ready · document attached' : 'Ready · marked by parent';
  }
  if (item.status === 'missing') return 'Missing';
  if (item.status === 'not applicable') return 'Not applicable';
  if (item.status === 'due later') return DUE_LATER_LABEL;
  return item.parentConfirmed ? 'Needs parent check · confirmed by parent' : 'Needs parent check · not confirmed by parent';
}

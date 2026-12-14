/**
 * Shared by the Prepare graph tests (graph.test.ts, routes.test.ts, mongo.test.ts): a body with every kind
 * of requirement, a scripted Gemini, a submit spy, and a dump of everything a checkpointer stored.
 * Every private value carries a unique marker ("…zq") so a leak check can't miss it or match by chance.
 */
import { GeminiTimeoutError, type GeminiParams, type GeminiResult } from '../geminiModels';

export const CHILD = 'Anyazq';
export const NOTE_REQUEST = 'Please mention the March start rewritezq';

/** What the parent's browser sends: one item of each kind (attached, open with an unattached file, done, N/A, due later, condition). */
export const body = () => ({
  centreName: 'Demo Centre',
  parentFirstName: 'Priya',
  childFirstName: CHILD,
  childAgeMonths: 22,
  careType: 'Fulltimezq',
  preferredStartDate: 'Marchzq 2027',
  parentNotes: 'Allergic to peanutszq',
  documents: [
    { fileName: 'birth_certificate_zq.pdf', attachedTo: "Child's Birth Certificate" },
    { fileName: 'immunization_record_zq.pdf', attachedTo: '' },
    { fileName: 'family-vacation-photo-zq.jpg', attachedTo: '' },
  ],
  requirements: [
    { requirement: "Child's Birth Certificate", sourceSentence: 'A copy of the birth certificate sourcezq.', citation: 'Handbook p.1 citationzq' },
    { requirement: 'Immunization History', sourceSentence: 'Immunization history sourcezq.' },
    { requirement: 'Emergency Contact Authorization', sourceSentence: 'Emergency contact sourcezq.' },
    { requirement: 'Family Information Sheetzq', sourceSentence: 'Family sheet sourcezq.' },
    { requirement: 'Custody documents (if applicable)zq', sourceSentence: 'Custody sourcezq.' },
    { requirement: 'Registration depositzq', sourceSentence: 'Deposit sourcezq.' },
    { requirement: 'Residence in the Annex catchment area', sourceSentence: 'Catchment sourcezq.' },
  ],
  completed: ['Family Information Sheetzq'],
  notApplicable: ['Custody documents (if applicable)zq'],
  dueLater: ['Registration depositzq'],
});

/** Private values that must never be saved with a run (the child's first name is checked separately: it may appear in the draft note). */
export const PRIVATE = [
  'Fulltimezq', 'Marchzq', 'peanutszq', 'birth_certificate_zq', 'immunization_record_zq', 'family-vacation-photo-zq',
  'sourcezq', 'citationzq', 'Family Information Sheetzq', 'Custody documents', 'Registration depositzq',
  'Immunization History', 'Emergency Contact', 'Emergency contact', 'catchment', 'rewritezq', 'childAgeMonths',
];

/** Names of the items rules decide (done, N/A, due later): never sent to Gemini. */
export const SETTLED_ITEMS = ['Family Information Sheetzq', 'Custody documents (if applicable)zq', 'Registration depositzq'];

export type StepScript = 'ok' | 'timeout' | 'error';

/** A scripted generateWithTimeout: records every prompt; match and draft succeed, time out or fail as told. */
export function fakeGemini(script: { match?: StepScript; draft?: StepScript; note?: string } = {}) {
  const prompts: string[] = [];
  const generate = async (_label: string, params: GeminiParams): Promise<GeminiResult> => {
    const text = String(params.contents);
    prompts.push(text);
    const step = text.startsWith('Match') ? 'match' : 'draft';
    const outcome = script[step] ?? 'ok';
    if (outcome === 'timeout') throw new GeminiTimeoutError('scripted timeout');
    if (outcome === 'error') throw new Error('scripted error');
    const reply =
      step === 'match'
        ? { checklist: [{ requirement: 'Immunization History', status: 'ready', matchedDocument: 'immunization_record_zq.pdf' }] }
        : { fields: [{ label: 'Emergency contact', value: '', source: 'parent to provide' }], noteToCentre: script.note ?? `Hello, I'm applying for my child ${CHILD}. Thank you, Priya.` };
    return { response: { text: JSON.stringify(reply) } as GeminiResult['response'], modelUsed: 'fake-model' };
  };
  return { generate, prompts };
}

/** A submit spy (the server binds the real submitApplication). */
export function submitSpy(delayMs = 0) {
  const calls: { applicationId: string; accountId: string }[] = [];
  const submit = async (applicationId: string, accountId: string) => {
    calls.push({ applicationId, accountId });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
  };
  return { submit, calls };
}

/** Everything a MemorySaver stored (checkpoints, metadata, writes), as text. */
export function dumpMemorySaver(saver: { storage: unknown; writes: unknown }): string {
  return JSON.stringify({ storage: saver.storage, writes: saver.writes }, (_k, v) =>
    v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : v
  );
}

/** The private values found in a dump; the draft notes are removed first (the child's name may appear there). */
export function leaks(dump: string, notes: string[] = []): string[] {
  let rest = dump;
  for (const n of notes) {
    rest = rest.split(n).join('');
    rest = rest.split(JSON.stringify(n).slice(1, -1)).join(''); // the note as it appears inside serialised JSON
  }
  return [...PRIVATE, CHILD].filter((w) => rest.includes(w));
}

/** Runs fn and returns what it logged (console.log / warn / error), restoring the console afterwards. */
export async function captureLogs<T>(fn: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  const record = (...args: unknown[]) => lines.push(args.map(String).join(' '));
  console.log = record;
  console.warn = record;
  console.error = record;
  try {
    return { result: await fn(), lines };
  } finally {
    Object.assign(console, orig);
  }
}

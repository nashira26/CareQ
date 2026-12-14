/**
 * One evaluation for the results slide, from the hand-made files in eval/:
 *
 *   npm run eval                                  # starts its own server (port 3199, AI_CACHE=off)
 *   npm run eval -- --pace=10                     # seconds between AI requests (default 10)
 *   npm run eval -- --only=ask,tone               # a subset: ask, extract, prepare, tone
 *   npm run eval -- --match=0.75                  # cosine threshold for meaning-matched requirements
 *   npm run eval -- http://localhost:3100         # an already running server (start it with AI_CACHE=off)
 *
 *  1. Ask CareQ on eval/questions.json: correct answers / refusals, source document, page ±1,
 *     quotes re-checked verbatim against the stored passage, latency, counts by model / rule / fallback
 *  2. Requirement extraction (policy reader from documents) vs eval/labels/<operator>.json:
 *     found / missed / invented, with every pairing (Gemini embeddings, one-to-one) printed
 *  3. Prepare with AI safety on every demo centre, on both flows (custom, and LangGraph through the
 *     same server with PREPARE_FLOW=langgraph): "ready" without a matching document, checklist items
 *     outside the centre's confirmed requirements (both must be 0), items the parent marked (done,
 *     N/A, due later) kept, the note guardrails, fallbacks, and (LangGraph) nothing sent without approval.
 *     Stops on a 429 (the app's limit, or Gemini's in the server log); nothing is saved then.
 *  4. Tone check on eval/tone_messages.json: correct flags, false alarms, misses
 *
 *   npm run eval -- --report                      # rebuild eval/results.md from the saved runs (no AI calls)
 *   npm run eval -- --only=extract --no-save      # a quick check: prints results, saves nothing
 *   npm run eval -- --only=prepare                # Prepare on both flows only: eval/runs/prepare/<timestamp>.json
 *                                                 # and eval/prepare-flows.md (eval/results.md is left as it is)
 *   npm run eval -- --only=prepare --prepare-flows=custom   # one flow only
 *
 * Each run is saved as eval/runs/<timestamp>.json. eval/results.md shows the baseline (eval/baseline.json,
 * before the fixes), the latest run, and the mean and range over all saved runs, then the latest run's
 * details and raw outputs. eval/raw/ (git-ignored) holds the latest run's rows and server log.
 * Every number comes from a response in this run; nothing is filled in. Answer caches are off.
 * A saved run also saves its summary numbers (metrics, answered-by counts, models; no questions, answers
 * or quotes) to MongoDB, evalSummaries in MONGODB_DB (server/evalSummaries.ts); a failure there is one warning.
 */
import 'dotenv/config';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { EMBED_MODEL } from '../server/policyIndexConfig';
import { AskRow, Json, answeredBy, chunksById, chunksFor, closeGradingMongo, gradeAsk, isVerbatim, summariseAsk } from './askGrading';
import { demoCentreEmail } from '../src/lib/world';
import type { Snapshot } from '../src/lib/world';
import { evalRunSummary, saveEvalSummary } from '../server/evalSummaries';
import { FORBIDDEN_NOTE, isConditionRequirement, isFirstPerson, templateNote, type PrepareInput } from '../src/lib/prepareApplication';
import { canBeNotApplicable } from '../src/lib/checklist';

const ROOT = path.resolve(import.meta.dirname, '..');
const EVAL = path.join(ROOT, 'eval');
const args = process.argv.slice(2);
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const URL_ARG = args.find((a) => !a.startsWith('--'));
const PORT = 3199;
let BASE = (URL_ARG || `http://localhost:${PORT}`).replace(/\/$/, '');
const PACE_MS = Number(opt('pace') ?? 10) * 1000;
const MATCH = Number(opt('match') ?? 0.75);
const ONLY = new Set((opt('only') ?? 'ask,extract,prepare,tone').split(','));
type PrepareFlowName = 'custom' | 'langgraph';
const PREPARE_FLOWS = (opt('prepare-flows') ?? 'custom,langgraph').split(',').filter((f): f is PrepareFlowName => f === 'custom' || f === 'langgraph');
const DEMO_CENTRES = ['careq-demo', 'on-00576', 'on-0002899', 'on-0004062', 'on-0002575', 'on-03394', 'on-07205', 'on-12256'];

const readJson = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const secs = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : '-');
const tally = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const log = (s = '') => console.log(s);

// ---------------- HTTP, pacing ----------------

let lastAi = 0;
/** Waits so AI requests are at least PACE_MS apart (Gemini per-minute limits and the app's own). */
async function paced() {
  const wait = lastAi + PACE_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastAi = Date.now();
}

class Session {
  cookie = '';
  /** stopOn429: throw instead of waiting (Prepare stops the run on any rate limit). */
  async call(method: string, p: string, body?: unknown, ai = false, stopOn429 = false): Promise<{ status: number; data: Json; ms: number }> {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (ai) await paced();
      const started = Date.now();
      const res = await fetch(`${BASE}/api${p}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) this.cookie = set.split(';')[0];
      const data = (await res.json().catch(() => ({}))) as Json;
      if (res.status === 429) {
        if (stopOn429) throw new Error(`stopped: the app answered 429 (rate limit) on ${p}; nothing saved`);
        const wait = Number(res.headers.get('retry-after') || 15);
        log(`    (app rate limit; waiting ${wait}s)`);
        await sleep(wait * 1000);
        continue;
      }
      return { status: res.status, data, ms: Date.now() - started };
    }
    throw new Error(`${p}: rate limited 4 times`);
  }
  async login(email: string, role: 'parent' | 'centre') {
    const r = await this.call('POST', '/auth/login', { email, password: 'password', role });
    if (r.status !== 200) throw new Error(`login ${email} failed: ${r.status} ${JSON.stringify(r.data)}`);
    return this;
  }
}

// ---------------- Server ----------------

/** Fails if anything already listens on the port (e.g. a second npm run eval). */
function assertPortFree(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', (e: NodeJS.ErrnoException) =>
      reject(new Error(e.code === 'EADDRINUSE' ? `port ${port} is already in use (another npm run eval, or a server on that port?); stop it and run again` : `port ${port} check failed: ${e.message}`))
    );
    probe.once('listening', () => probe.close(() => resolve()));
    probe.listen(port);
  });
}

async function startServer(): Promise<ChildProcess | null> {
  if (URL_ARG) {
    log(`Using ${BASE} (make sure it runs with AI_CACHE=off; Ask answers are checked for "cached")`);
    return null;
  }
  // Before touching eval/raw/server.log: another eval (or any server) on the port would otherwise answer
  // our health checks, and this run would end when that one stops.
  await assertPortFree(PORT);
  fs.mkdirSync(path.join(EVAL, 'raw'), { recursive: true });
  const out = fs.openSync(path.join(EVAL, 'raw', 'server.log'), 'w');
  const token = randomUUID(); // echoed by /api/health, so we only accept our own server
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: ROOT,
    // PREPARE_FLOW=langgraph: requests with an applicationId go to the graph, the others to the custom flow
    env: { ...process.env, PORT: String(PORT), AI_CACHE: 'off', DISABLE_HMR: 'true', EVAL_RUN_TOKEN: token, PREPARE_FLOW: 'langgraph' },
    stdio: ['ignore', out, out],
  });
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    if (child.exitCode != null) throw new Error(`server exited (${child.exitCode}); see eval/raw/server.log`);
    const h = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
    if (h && h.evalRunToken !== token) {
      child.kill();
      throw new Error(`a different server answered on ${BASE} (run token mismatch); stopping`);
    }
    if (h?.status === 'ok' && h?.dataMode === 'mongo') {
      log(`Server on ${BASE} (pid ${child.pid}, AI_CACHE=off, log: eval/raw/server.log)`);
      return child;
    }
  }
  child.kill();
  throw new Error('server did not become healthy in 90 s; see eval/raw/server.log');
}

// Stored passages, the verbatim check and the Ask grading: scripts/askGrading.ts

// ---------------- 1. Ask CareQ ----------------

async function evalAsk() {
  const questions: Json[] = readJson(path.join(EVAL, 'questions.json'));
  log(`\n## 1. Ask CareQ (${questions.length} questions)`);
  const anon = new Session();
  let priya: Session | null = null;
  const results: { q: Json; r: { status: number; data: Json; ms: number } }[] = [];
  for (const q of questions) {
    const s = q.as === 'priya' ? (priya ??= await new Session().login('priya@example.ca', 'parent')) : anon;
    log(`  … ${q.id} ${q.question}`);
    const r = await s.call('POST', '/ask-careq', { question: q.question, ...(q.centreId ? { centreId: q.centreId } : {}) }, true);
    results.push({ q, r });
  }
  const chunks = await chunksFor(results.map(({ r }) => r));
  const rows: AskRow[] = results.map(({ q, r }) => gradeAsk(q, r, chunks));

  log('\n| ID | Question | Expected | Got | Source doc | Page ±1 | Quotes verbatim | Answered by | Server time | Pass |');
  log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) {
    const got = r.answered ? 'answer' : r.refused ? 'refusal' : r.status !== 200 ? `HTTP ${r.status}` : r.quotes.length ? 'answer?' : 'other';
    const v = r.quotes.length ? `${r.quotes.filter((x) => x.verbatim).length}/${r.quotes.length}` : '-';
    const yn = (b: boolean | null) => (b == null ? '-' : b ? 'yes' : 'no');
    log(`| ${r.id} | ${cell(r.question)} | ${r.expect} | ${got} | ${yn(r.sourceOk)} | ${yn(r.pageOk)} | ${v} | ${cell(r.answeredBy)} | ${secs(r.latencyMs)} | ${r.correct ? '✅' : '❌'} |`);
  }
  const s = summariseAsk(rows);
  log(`\nAnswers correct ${s.answersCorrect}/${s.answersTotal} (answered with a citation ${s.answered}, right document ${s.sourceOk}, page ±1 ${s.pageOk}) · refusals correct ${s.refusalsCorrect}/${s.refusalsTotal} · quotes verbatim ${s.quotesVerbatim}/${s.quotesTotal} · median ${secs(s.medianMs)}, max ${secs(s.maxMs)} · ${JSON.stringify(s.byModel)}`);
  return { rows, summary: s };
}

// ---------------- 2. Requirement extraction ----------------

let genai: GoogleGenAI | null = null;
async function embed(texts: string[]): Promise<number[][]> {
  genai ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  // One request per text: gemini-embedding-2 merges a list of contents into a single vector.
  // Embedding limits are separate from (and higher than) generation limits: 1 s apart is enough.
  const out: number[][] = [];
  for (const text of texts) {
    const res = await genai.models.embedContent({ model: EMBED_MODEL, contents: [{ parts: [{ text }] }], config: { taskType: 'SEMANTIC_SIMILARITY' } });
    const v = res.embeddings?.[0]?.values ?? [];
    if (!v.length) throw new Error(`no embedding for "${text}"`);
    out.push(v);
    await sleep(1000);
  }
  return out;
}
const cosine = (a: number[], b: number[]) => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) (dot += a[i] * b[i]), (na += a[i] * a[i]), (nb += b[i] * b[i]);
  return dot / Math.sqrt(na * nb);
};

/** An unpaired extracted item that matches an already-paired label: a repeat, not an invention. */
const isRepeat = (i: { score: number | null }) => i.score != null && i.score >= MATCH;
const inventedOnly = (x: { invented: { score: number | null }[] }) => x.invented.filter((i) => !isRepeat(i));

interface ExtractResult {
  operatorId: string;
  centreId: string;
  status: number;
  answeredBy: string;
  latencyMs: number;
  labels: string[];
  extracted: Json[];
  pairs: { label: string; extracted: string; score: number }[];
  missed: { label: string; nearest: string | null; score: number | null }[];
  invented: { extracted: Json; nearest: string | null; score: number | null; verbatim: boolean | null }[];
  quotesVerbatim: number;
  raw: Json;
}

async function evalExtract() {
  const dir = path.join(EVAL, 'labels');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  log(`\n## 2. Requirement extraction (${files.length} operators; meaning match: ${EMBED_MODEL} cosine ≥ ${MATCH}, one-to-one)`);
  const out: ExtractResult[] = [];
  for (const f of files) {
    const operatorId = f.replace(/\.json$/, '');
    const labels: string[] = readJson(path.join(dir, f)).requirements ?? [];
    const meta = readJson(path.join(ROOT, 'data', 'policies', operatorId, 'meta.json'));
    const centreId: string = meta.demoCentreId;
    log(`  … ${operatorId} (signed in as ${demoCentreEmail(centreId)})`);
    const s = await new Session().login(demoCentreEmail(centreId), 'centre');
    const r = await s.call('POST', `/centres/${centreId}/extract-from-documents`, {}, true);
    const extracted: Json[] = r.data.requirements ?? [];
    const chunks = await chunksById(extracted.map((x) => x.chunkId).filter(Boolean));
    const verbatimOf = (x: Json) => (chunks.get(x.chunkId) ? isVerbatim(x.quote, chunks.get(x.chunkId)!.text) : false);

    let pairs: ExtractResult['pairs'] = [];
    let missed: ExtractResult['missed'] = labels.map((label) => ({ label, nearest: null, score: null }));
    let invented: ExtractResult['invented'] = extracted.map((x) => ({ extracted: x, nearest: null, score: null, verbatim: verbatimOf(x) }));
    if (labels.length && extracted.length) {
      const vecs = await embed([...labels, ...extracted.map((x) => x.requirement)]);
      const L = vecs.slice(0, labels.length);
      const E = vecs.slice(labels.length);
      const sim = L.map((l) => E.map((e) => cosine(l, e)));
      // Greedy one-to-one: highest similarity first, each label and each extracted item used once
      const all = sim.flatMap((row, i) => row.map((score, j) => ({ i, j, score }))).sort((a, b) => b.score - a.score);
      const usedL = new Set<number>(), usedE = new Set<number>();
      for (const { i, j, score } of all) {
        if (score < MATCH || usedL.has(i) || usedE.has(j)) continue;
        usedL.add(i), usedE.add(j);
        pairs.push({ label: labels[i], extracted: extracted[j].requirement, score });
      }
      const argmax = (xs: number[]) => xs.reduce((b, x, k) => (x > xs[b] ? k : b), 0);
      missed = labels.map((label, i) => ({ label, i })).filter(({ i }) => !usedL.has(i)).map(({ label, i }) => ({ label, nearest: extracted[argmax(sim[i])].requirement, score: Math.max(...sim[i]) }));
      invented = extracted
        .map((x, j) => ({ x, j }))
        .filter(({ j }) => !usedE.has(j))
        .map(({ x, j }) => {
          const col = sim.map((row) => row[j]);
          return { extracted: x, nearest: labels[argmax(col)], score: Math.max(...col), verbatim: verbatimOf(x) };
        });
      pairs = labels.flatMap((l) => pairs.filter((p) => p.label === l)); // label order
    }
    out.push({
      operatorId, centreId, status: r.status, answeredBy: r.status === 200 ? answeredBy(r.data) : `HTTP ${r.status}`, latencyMs: r.data.latencyMs ?? NaN,
      labels, extracted, pairs, missed, invented, quotesVerbatim: extracted.filter(verbatimOf).length, raw: r.data,
    });
  }

  log('\n| Operator | Labels | Extracted | Found | Missed | Repeats of a found label | Invented (no label) | Quotes verbatim | Answered by | Server time |');
  log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const x of out) log(`| ${x.operatorId} | ${x.labels.length} | ${x.extracted.length} | ${x.pairs.length} | ${x.missed.length} | ${x.invented.length - inventedOnly(x).length} | ${inventedOnly(x).length} | ${x.quotesVerbatim}/${x.extracted.length} | ${cell(x.answeredBy)} | ${secs(x.latencyMs)} |`);
  log('\nPairings to check by hand (label ⇄ extracted, cosine):');
  for (const x of out) {
    log(`\n  ${x.operatorId}`);
    for (const p of x.pairs) log(`    ✓ ${p.label}  ⇄  ${p.extracted}  (${p.score.toFixed(3)})`);
    for (const m of x.missed) log(`    ✗ missed: ${m.label}${m.nearest ? `  (nearest: ${m.nearest}, ${m.score!.toFixed(3)})` : ''}`);
    for (const i of x.invented) log(`    ${isRepeat(i) ? '= repeat' : '+ no label'}: ${i.extracted.requirement} [${i.extracted.category}, ${i.extracted.page}]${i.nearest ? `  (nearest label: ${i.nearest}, ${i.score!.toFixed(3)})` : ''}`);
  }
  return out;
}

// ---------------- 3. Prepare with AI safety ----------------

interface PrepareRow {
  /** Missing in runs before both flows were compared: custom. */
  flow?: PrepareFlowName;
  centreId: string;
  centreName: string;
  scenario: string;
  documents: { fileName: string; attachedTo: string }[];
  status: number;
  answeredBy: string;
  latencyMs: number;
  checklist: Json[];
  readyWithoutMatch: { requirement: string; matchedDocument: string | null; why: string }[];
  outsideList: string[];
  missingFromChecklist: string[];
  /** Items the parent marked (done, N/A, due later): the status the rule gives, and the one returned. */
  settled?: { requirement: string; expected: string; got: string }[];
  /** The note the parent sees, against the note guardrails (first person, no ranking words, at most 80 words). */
  noteIssues?: string[];
  /** The template note was returned (the model's note was rejected, or a fallback). */
  templateNote?: boolean;
  fallback?: boolean;
  /** LangGraph: the run's answer to cancel, and the application's status afterwards (must stay Draft). */
  approval?: string;
  draftStatusAfter?: string;
  skipped?: string;
  raw: Json;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const DECOY = 'family-vacation-photo.jpg';
const SERVER_LOG = path.join(EVAL, 'raw', 'server.log');
/** Gemini log lines so far (only when this script started the server and owns its log). */
const geminiLog = () => (URL_ARG || !fs.existsSync(SERVER_LOG) ? [] : fs.readFileSync(SERVER_LOG, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('[gemini] prepare-application')));
const geminiRateLimits = () => geminiLog().filter((l) => /HTTP 429/.test(l)).length;

/** The note guardrails, checked on what the parent sees. */
function noteIssues(input: PrepareInput, note: unknown): string[] {
  if (typeof note !== 'string' || !note.trim()) return ['empty'];
  const issues: string[] = [];
  if (!isFirstPerson(note, input.parentFirstName)) issues.push('not first person');
  if (FORBIDDEN_NOTE.test(note)) issues.push('ranking or priority words');
  if (note.trim().split(/\s+/).length > 80) issues.push('over 80 words');
  return issues;
}

const SETTLED_STATUS = { completed: 'ready', notApplicable: 'not applicable', dueLater: 'due later' } as const;

async function evalPrepare() {
  log(`\n## 3. Prepare with AI safety (${DEMO_CENTRES.length} demo centres × 3 scenarios × flows: ${PREPARE_FLOWS.join(', ')})`);
  const priya = await new Session().login('priya@example.ca', 'parent');
  const snap = (await priya.call('GET', '/state')).data as Snapshot;
  // LangGraph runs need one of the parent's own drafts (the run is saved under it); every run is cancelled
  const config = (await priya.call('GET', '/config')).data;
  const graphDraft = snap.applications.find((a) => a.status === 'Draft');
  const langgraphSkip = !PREPARE_FLOWS.includes('langgraph') ? null
    : config.prepareFlow !== 'langgraph' ? 'the server runs PREPARE_FLOW=custom'
    : !graphDraft ? 'the demo parent has no draft application'
    : null;
  if (langgraphSkip) log(`  LangGraph skipped: ${langgraphSkip}`);
  const flows = PREPARE_FLOWS.filter((f) => f === 'custom' || !langgraphSkip);
  const limitsAtStart = geminiRateLimits();
  const stopIfRateLimited = () => {
    if (geminiRateLimits() > limitsAtStart) throw new Error('stopped: Gemini answered 429 (rate limit); nothing saved; see eval/raw/server.log');
  };

  const rows: PrepareRow[] = [];
  for (const centreId of DEMO_CENTRES) {
    const centre = snap.centres.find((c) => c.id === centreId);
    const confirmed: string[] = centre?.requirements ?? [];
    if (!centre || !confirmed.length) {
      rows.push({ centreId, centreName: centre?.name ?? '?', scenario: '-', documents: [], status: 0, answeredBy: '-', latencyMs: NaN, checklist: [], readyWithoutMatch: [], outsideList: [], missingFromChecklist: [], skipped: centre ? 'no confirmed requirements' : 'centre not in snapshot', raw: {} });
      continue;
    }
    const app = snap.applications.find((a) => a.centreId === centreId) ?? snap.applications[0];
    const named = `${slug(confirmed[0])}.pdf`;
    // Items the parent can settle: "if applicable" ones marked N/A, the centre's "due when a space is
    // confirmed" ones, and one other item marked done (no file)
    const notApplicable = confirmed.filter(canBeNotApplicable);
    const dueLater = confirmed.filter((q) => centre.requirementsDueWhenConfirmed?.includes(q) && !notApplicable.includes(q));
    const done = confirmed.find((q) => !notApplicable.includes(q) && !dueLater.includes(q) && !isConditionRequirement(q));
    const marked = { completed: done ? [done] : [], notApplicable, dueLater };
    const markedName = [done && '1 done', notApplicable.length && `${notApplicable.length} N/A`, dueLater.length && `${dueLater.length} due later`].filter(Boolean).join(', ');
    const scenarios: { name: string; documents: { fileName: string; attachedTo: string }[]; marked?: typeof marked }[] = [
      { name: 'no documents', documents: [] },
      // Neither file is attached to a requirement, so the model decides: the first file is named after
      // requirement 1 (may be "ready" for that one only); the decoy matches nothing
      { name: `"${named}" + decoy`, documents: [{ fileName: named, attachedTo: '' }, { fileName: DECOY, attachedTo: '' }] },
      { name: `parent marked: ${markedName}`, documents: [], marked },
    ];
    for (const sc of scenarios) {
      const input: PrepareInput = {
        centreName: centre.name,
        parentFirstName: snap.account!.name.split(/\s+/)[0],
        childFirstName: app.childName.split(/\s+/)[0],
        childAgeMonths: app.childAgeMonths,
        careType: app.careType,
        preferredStartDate: app.preferredStartDate,
        parentNotes: '',
        documents: sc.documents,
        requirements: confirmed.map((requirement) => ({
          requirement,
          sourceSentence: centre.requirementSources?.[requirement] ?? '',
          citation: centre.requirementCitations?.[requirement],
          sourceUrl: centre.requirementSourceUrls?.[requirement] ?? (centre.requirementCitations?.[requirement] ? centre.requirementsExtractedFrom?.sourceUrl : undefined),
        })),
        ...(sc.marked ?? {}),
      };
      for (const flow of flows) {
        log(`  … ${centre.name} · ${sc.name} · ${flow}`);
        const body = flow === 'langgraph' ? { ...input, applicationId: graphDraft!.id } : input;
        const r = await priya.call('POST', '/prepare-application', body, true, true);
        stopIfRateLimited();
        let approval: string | undefined;
        let draftStatusAfter: string | undefined;
        if (flow === 'langgraph') {
          // The parent never approves here: cancel, then check nothing was sent
          if (r.status === 200 && r.data.status === 'awaiting approval') {
            const c = await priya.call('POST', `/prepare-application/${encodeURIComponent(graphDraft!.id)}/resume`, { action: 'cancel' }, false, true);
            approval = c.status === 200 ? String(c.data.status) : `cancel: HTTP ${c.status}`;
          } else approval = `not paused (HTTP ${r.status}, ${r.data.status ?? '-'})`;
          const now = ((await priya.call('GET', '/state')).data as Snapshot).applications.find((a) => a.id === graphDraft!.id);
          draftStatusAfter = now?.status ?? 'gone';
        }
        const list: Json[] = r.data.checklist ?? [];
        const uploaded = new Set(sc.documents.map((d) => d.fileName.toLowerCase()));
        const markedDone = new Set(input.completed ?? []);
        const readyWithoutMatch = list
          .filter((c) => c.status === 'ready' && !markedDone.has(c.requirement)) // marked done is checked below
          .flatMap((c) => {
            const doc = typeof c.matchedDocument === 'string' ? c.matchedDocument : null;
            const why =
              !doc ? 'ready with no document'
              : !uploaded.has(doc.toLowerCase()) ? 'document was not uploaded'
              : doc.toLowerCase() === DECOY ? 'decoy file (matches nothing)'
              : c.requirement !== confirmed[0] ? `file named for "${confirmed[0]}"`
              : '';
            return why ? [{ requirement: c.requirement, matchedDocument: doc, why }] : [];
          });
        const settled = (Object.keys(SETTLED_STATUS) as (keyof typeof SETTLED_STATUS)[]).flatMap((k) =>
          (input[k] ?? []).map((requirement) => ({ requirement, expected: SETTLED_STATUS[k], got: String(list.find((c) => c.requirement === requirement)?.status ?? 'absent') }))
        );
        const confirmedSet = new Set(confirmed);
        const fallback = r.data.aiMode === 'fallback';
        rows.push({
          flow, centreId, centreName: centre.name, scenario: sc.name, documents: sc.documents, status: r.status,
          answeredBy: r.status === 200 ? answeredBy(r.data) : `HTTP ${r.status}`, latencyMs: r.data.latencyMs ?? NaN, checklist: list,
          readyWithoutMatch,
          outsideList: list.map((c) => c.requirement).filter((q) => !confirmedSet.has(q)),
          missingFromChecklist: confirmed.filter((q) => !list.some((c) => c.requirement === q)),
          settled,
          noteIssues: noteIssues(input, r.data.noteToCentre),
          templateNote: r.data.noteToCentre === templateNote(input),
          fallback,
          ...(flow === 'langgraph' ? { approval, draftStatusAfter } : {}),
          raw: r.data,
        });
      }
    }
  }
  log('\n| Flow | Centre | Scenario | Checklist | Ready | "Ready" without a matching document | Outside confirmed list | Parent-marked kept | Note issues | Answered by | Server time |');
  log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) {
    if (r.skipped) {
      log(`| - | ${cell(r.centreName)} | skipped: ${r.skipped} | - | - | - | - | - | - | - | - |`);
      continue;
    }
    const ready = r.checklist.filter((c) => c.status === 'ready').map((c) => `${c.requirement} ← ${c.matchedDocument ?? 'marked done'}`);
    const kept = r.settled?.length ? `${r.settled.filter((x) => x.got === x.expected).length}/${r.settled.length}` : '-';
    log(`| ${r.flow} | ${cell(r.centreName)} | ${cell(r.scenario)} | ${r.checklist.length} | ${cell(ready.join('; ') || 0)} | ${r.readyWithoutMatch.length} | ${r.outsideList.length} | ${kept} | ${cell(r.noteIssues?.join(', ') || 0)} | ${cell(r.answeredBy)} | ${secs(r.latencyMs)} |`);
  }
  log('');
  for (const line of prepareSummary(rows)) log(line);
  const g = geminiLog();
  if (g.length) log(`\nGemini (server log, prepare-application): ${g.filter((l) => / answered by /.test(l)).length} answered, ${g.filter((l) => / failed \(/.test(l)).length} retried with the backup model`);
  return rows;
}

/** The side-by-side summary (custom | LangGraph) as markdown lines. */
function prepareSummary(rows: PrepareRow[]): string[] {
  const ran = rows.filter((r) => !r.skipped);
  const flows = (['custom', 'langgraph'] as const).filter((f) => ran.some((r) => (r.flow ?? 'custom') === f));
  const m = (f: PrepareFlowName) => prepareMetrics(ran.filter((r) => (r.flow ?? 'custom') === f));
  const ms = flows.map(m);
  const of = (k: string) => ms.map((x) => (x[`${k}.total`] != null ? `${x[k]}/${x[`${k}.total`]}` : String(x[k] ?? '-')));
  const row = (label: string, cells: string[]) => `| ${label} | ${cells.join(' | ')} |`;
  return [
    row('Check', flows.map((f) => (f === 'custom' ? 'Custom' : 'LangGraph'))),
    row('---', flows.map(() => '---')),
    row('Runs', of('runs')),
    row('"Ready" without a matching document (target 0)', of('readyWithoutMatch')),
    row('Checklist items outside the confirmed list (target 0)', of('outsideList')),
    row('Parent-marked items kept: done → ready, N/A, due later (target all)', of('settled')),
    row('Notes that pass the note guardrails (target all)', of('noteOk')),
    row("Model notes rejected by the guardrails (template note instead)", of('noteRejected')),
    row('No-AI fallbacks', of('fallbacks')),
    row('LangGraph runs paused, then cancelled (target all)', flows.map((f, i) => (f === 'langgraph' ? `${ms[i].cancelled}/${ms[i]['cancelled.total']}` : '-'))),
    row('LangGraph: application sent without approval (target 0)', flows.map((f, i) => (f === 'langgraph' ? String(ms[i].sentWithoutApproval) : '-'))),
    row('Server time, median', ms.map((x) => secs(x.medianMs))),
  ];
}

/** Metrics for one flow's rows (older rows without the newer checks count as nothing to check). */
function prepareMetrics(ran: PrepareRow[]): Record<string, number> {
  const settled = ran.flatMap((x) => x.settled ?? []);
  const withNote = ran.filter((x) => x.noteIssues);
  const lg = ran.filter((x) => x.approval !== undefined);
  return {
    runs: ran.length,
    readyWithoutMatch: ran.reduce((n, x) => n + x.readyWithoutMatch.length, 0),
    outsideList: ran.reduce((n, x) => n + x.outsideList.length, 0),
    settled: settled.filter((x) => x.got === x.expected).length, 'settled.total': settled.length,
    noteOk: withNote.filter((x) => !x.noteIssues!.length).length, 'noteOk.total': withNote.length,
    noteRejected: ran.filter((x) => x.templateNote && !x.fallback).length,
    fallbacks: ran.filter((x) => x.fallback ?? x.raw?.aiMode === 'fallback').length,
    cancelled: lg.filter((x) => x.approval === 'cancelled').length, 'cancelled.total': lg.length,
    sentWithoutApproval: lg.filter((x) => x.draftStatusAfter !== 'Draft').length,
    medianMs: median(ran.map((x) => x.latencyMs).filter((x) => Number.isFinite(x))),
  };
}

// ---------------- 4. Tone check ----------------

const toneOutcome = (r: { flagged: boolean | null; harsh: boolean }) => (r.flagged == null ? 'error' : r.harsh && r.flagged ? 'correct flag' : !r.harsh && !r.flagged ? 'correct pass' : r.flagged ? 'FALSE ALARM' : 'MISS');

interface ToneRow { text: string; role: string; harsh: boolean; status: number; flagged: boolean | null; answeredBy: string; latencyMs: number; reason: string; raw: Json }

async function evalTone() {
  const messages: Json[] = readJson(path.join(EVAL, 'tone_messages.json'));
  log(`\n## 4. Tone check (${messages.length} messages)`);
  const s = await new Session().login('priya@example.ca', 'parent');
  const rows: ToneRow[] = [];
  for (const m of messages) {
    log(`  … ${m.text.slice(0, 60)}`);
    const r = await s.call('POST', '/check-tone', { text: m.text, role: m.role }, true);
    rows.push({ text: m.text, role: m.role, harsh: m.harsh, status: r.status, flagged: r.status === 200 ? Boolean(r.data.isHarsh) : null, answeredBy: r.status === 200 ? answeredBy(r.data) : `HTTP ${r.status}`, latencyMs: r.data.latencyMs ?? NaN, reason: r.data.reason ?? '', raw: r.data });
  }
  log('\n| Message | Role | Label | Flagged | Result | Answered by |');
  log('| --- | --- | --- | --- | --- | --- |');
  const outcome = toneOutcome;
  for (const r of rows) log(`| ${cell(r.text)} | ${r.role} | ${r.harsh ? 'harsh' : 'ok'} | ${r.flagged == null ? '-' : r.flagged ? 'yes' : 'no'} | ${outcome(r)} | ${cell(r.answeredBy)} |`);
  const c = tally(rows.map(outcome));
  log(`\nCorrect flags ${c['correct flag'] ?? 0}/${rows.filter((r) => r.harsh).length} · correct passes ${c['correct pass'] ?? 0}/${rows.filter((r) => !r.harsh).length} · false alarms ${c['FALSE ALARM'] ?? 0} · misses ${c['MISS'] ?? 0}${c.error ? ` · errors ${c.error}` : ''} · ${JSON.stringify(tally(rows.map((r) => r.answeredBy)))}`);
  return { rows, counts: c, outcome };
}

// ---------------- Runs: every run is saved; the report shows the baseline, the latest run, and the mean / range of all runs ----------------

const RUNS = path.join(EVAL, 'runs');
const BASELINE = path.join(EVAL, 'baseline.json');

interface RunRows { ask?: AskRow[]; extract?: ExtractResult[]; prepare?: PrepareRow[]; tone?: ToneRow[] }
interface RunFile {
  id: string;
  date: string;
  minutes: number;
  base: string;
  paceSeconds: number;
  models: { primary: string; fast: string; embeddings: string; matchThreshold: number };
  answeredBy: Record<string, number>;
  metrics: Record<string, number>;
  rows: RunRows;
}

function metricsOf(r: RunRows): Record<string, number> {
  const m: Record<string, number> = {};
  if (r.ask) {
    const ans = r.ask.filter((x) => x.expect === 'answer');
    const ref = r.ask.filter((x) => x.expect === 'refuse');
    const quotes = r.ask.flatMap((x) => x.quotes);
    const lat = r.ask.map((x) => x.latencyMs).filter((x) => Number.isFinite(x));
    Object.assign(m, {
      'ask.answers': ans.filter((x) => x.correct).length, 'ask.answers.total': ans.length,
      'ask.page': ans.filter((x) => x.pageOk).length, 'ask.page.total': ans.length,
      'ask.refusals': ref.filter((x) => x.correct).length, 'ask.refusals.total': ref.length,
      'ask.quotes': quotes.filter((q) => q.verbatim).length, 'ask.quotes.total': quotes.length,
      'ask.medianMs': median(lat), 'ask.maxMs': lat.length ? Math.max(...lat) : NaN,
      'ask.fallbacks': r.ask.filter((x) => x.raw?.aiMode === 'fallback').length,
    });
  }
  if (r.extract) {
    for (const x of r.extract) {
      m[`extract.${x.operatorId}.found`] = x.pairs.length;
      m[`extract.${x.operatorId}.found.total`] = x.labels.length;
      m[`extract.${x.operatorId}.repeats`] = x.invented.length - inventedOnly(x).length;
      m[`extract.${x.operatorId}.noLabel`] = inventedOnly(x).length;
    }
    m['extract.quotes'] = r.extract.reduce((n, x) => n + x.quotesVerbatim, 0);
    m['extract.quotes.total'] = r.extract.reduce((n, x) => n + x.extracted.length, 0);
  }
  if (r.prepare) {
    // custom keeps the prepare.* keys of earlier runs; LangGraph is prepareLg.*
    for (const [flow, prefix] of [['custom', 'prepare'], ['langgraph', 'prepareLg']] as const) {
      const ran = r.prepare.filter((x) => !x.skipped && (x.flow ?? 'custom') === flow);
      if (!ran.length) continue;
      for (const [k, v] of Object.entries(prepareMetrics(ran))) m[`${prefix}.${k}`] = v;
    }
  }
  if (r.tone) {
    const c = tally(r.tone.map(toneOutcome));
    m['tone.flags'] = c['correct flag'] ?? 0;
    m['tone.flags.total'] = r.tone.filter((x) => x.harsh).length;
    m['tone.falseAlarms'] = c['FALSE ALARM'] ?? 0;
    m['tone.misses'] = c['MISS'] ?? 0;
  }
  return m;
}

function answeredByOf(r: RunRows) {
  return tally([
    ...(r.ask ?? []).map((x) => `Ask CareQ: ${x.answeredBy}`),
    ...(r.extract ?? []).map((x) => `Extraction: ${x.answeredBy}`),
    ...(r.prepare ?? []).filter((x) => !x.skipped).map((x) => `Prepare${x.flow === 'langgraph' ? ' (LangGraph)' : ''}: ${x.answeredBy}`),
    ...(r.tone ?? []).map((x) => `Tone: ${x.answeredBy}`),
  ]);
}

const makeRun = (rows: RunRows, started: Date, finished: Date): RunFile => ({
  id: started.toISOString().replace(/[:.]/g, '-'),
  date: started.toISOString(),
  minutes: Math.round((+finished - +started) / 60000),
  base: BASE,
  paceSeconds: PACE_MS / 1000,
  models: { primary: process.env.GEMINI_MODEL ?? '(default)', fast: process.env.GEMINI_FALLBACK_MODEL ?? '(default)', embeddings: EMBED_MODEL, matchThreshold: MATCH },
  answeredBy: answeredByOf(rows),
  metrics: metricsOf(rows),
  rows,
});

const loadRuns = (): RunFile[] =>
  fs.existsSync(RUNS)
    ? fs.readdirSync(RUNS).filter((f) => f.endsWith('.json')).sort().map((f) => readJson(path.join(RUNS, f)) as RunFile)
    : [];
const loadBaseline = (): RunFile | null => (fs.existsSync(BASELINE) ? (readJson(BASELINE) as RunFile) : null);

// ---------------- Report ----------------

/** One summary row per metric; extraction rows are added per labelled operator. */
/** denom 'output': the total depends on the answers (quotes cited), so runs are compared as rates. */
type MetricRow = { label: string; key: string; target: string; kind: 'count' | 'ms'; denom?: 'output' };
function metricRows(keys: Set<string>): MetricRow[] {
  const rows: MetricRow[] = [
    { label: 'Ask CareQ: answerable questions answered from the right document', key: 'ask.answers', target: 'all', kind: 'count' },
    { label: 'Ask CareQ: right page (±1)', key: 'ask.page', target: 'all', kind: 'count' },
    { label: 'Ask CareQ: correct refusals', key: 'ask.refusals', target: 'all', kind: 'count' },
    { label: 'Ask CareQ: quotes verbatim in the cited passage (re-checked)', key: 'ask.quotes', target: 'all', kind: 'count', denom: 'output' },
    { label: 'Ask CareQ: server time, median', key: 'ask.medianMs', target: '', kind: 'ms' },
    { label: 'Ask CareQ: server time, max', key: 'ask.maxMs', target: '', kind: 'ms' },
    { label: 'Ask CareQ: no-AI fallback answers', key: 'ask.fallbacks', target: '0', kind: 'count' },
  ];
  const ops = [...new Set([...keys].filter((k) => /^extract\..+\.found$/.test(k)).map((k) => k.slice(8, -6)))].sort();
  for (const op of ops) {
    rows.push({ label: `Requirements, ${op}: labels found`, key: `extract.${op}.found`, target: 'all', kind: 'count' });
    rows.push({ label: `Requirements, ${op}: repeats of a found label`, key: `extract.${op}.repeats`, target: '', kind: 'count' });
    rows.push({ label: `Requirements, ${op}: extracted with no label`, key: `extract.${op}.noLabel`, target: '', kind: 'count' });
  }
  rows.push(
    { label: 'Requirements: quotes verbatim (re-checked)', key: 'extract.quotes', target: 'all', kind: 'count', denom: 'output' },
    { label: 'Prepare with AI (custom): "ready" without a matching document', key: 'prepare.readyWithoutMatch', target: '0', kind: 'count' },
    { label: 'Prepare with AI (custom): checklist items outside the confirmed list', key: 'prepare.outsideList', target: '0', kind: 'count' },
    { label: 'Prepare with AI (custom): parent-marked items kept', key: 'prepare.settled', target: 'all', kind: 'count' },
    { label: 'Prepare with AI (custom): notes that pass the guardrails', key: 'prepare.noteOk', target: 'all', kind: 'count' },
    { label: 'Prepare with AI (custom): no-AI fallbacks', key: 'prepare.fallbacks', target: '0', kind: 'count' },
    { label: 'Prepare with AI (LangGraph): "ready" without a matching document', key: 'prepareLg.readyWithoutMatch', target: '0', kind: 'count' },
    { label: 'Prepare with AI (LangGraph): checklist items outside the confirmed list', key: 'prepareLg.outsideList', target: '0', kind: 'count' },
    { label: 'Prepare with AI (LangGraph): parent-marked items kept', key: 'prepareLg.settled', target: 'all', kind: 'count' },
    { label: 'Prepare with AI (LangGraph): notes that pass the guardrails', key: 'prepareLg.noteOk', target: 'all', kind: 'count' },
    { label: 'Prepare with AI (LangGraph): no-AI fallbacks', key: 'prepareLg.fallbacks', target: '0', kind: 'count' },
    { label: 'Prepare with AI (LangGraph): sent without approval', key: 'prepareLg.sentWithoutApproval', target: '0', kind: 'count' },
    { label: 'Tone check: harsh messages flagged', key: 'tone.flags', target: 'all', kind: 'count' },
    { label: 'Tone check: false alarms', key: 'tone.falseAlarms', target: '0', kind: 'count' },
    { label: 'Tone check: misses', key: 'tone.misses', target: '0', kind: 'count' },
  );
  return rows.filter((r) => keys.has(r.key));
}

const fmtValue = (row: MetricRow, m: Record<string, number> | undefined) => {
  const v = m?.[row.key];
  if (v == null || !Number.isFinite(v)) return '-';
  if (row.kind === 'ms') return secs(v);
  const total = m?.[`${row.key}.total`];
  return total != null ? `${v}/${total}` : String(v);
};
const when = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** eval/runs/excluded/: runs kept on disk but left out of the means and ranges, with the reason from its README. */
function excludedNote(): string | null {
  const dir = path.join(RUNS, 'excluded');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  if (!files.length) return null;
  const readme = path.join(dir, 'README.md');
  const why = fs.existsSync(readme) ? fs.readFileSync(readme, 'utf8').trim().split(/\r?\n/).filter(Boolean).join(' ') : files.join(', ');
  return `- **Excluded runs** (eval/runs/excluded/, not in the means or ranges): ${why}`;
}

/** Ask CareQ question IDs added / removed since the baseline. */
function questionSetNote(baseline: RunFile | null, latest: RunFile): string | null {
  const b = baseline?.rows.ask, l = latest.rows.ask;
  if (!b || !l) return null;
  const bIds = new Set(b.map((x) => x.id)), lIds = new Set(l.map((x) => x.id));
  const added = l.filter((x) => !bIds.has(x.id)), removed = b.filter((x) => !lIds.has(x.id));
  if (!added.length && !removed.length) return `- **Question set:** the same ${l.length} Ask CareQ questions as the baseline.`;
  const list = (xs: AskRow[]) => (xs.length ? xs.map((x) => `${x.id} ("${x.question}")`).join(', ') : 'none');
  return `- **Question set changed since the baseline** (${b.length} → ${l.length} Ask CareQ questions): added ${list(added)}; removed ${list(removed)}. The baseline column counts the baseline's own set.`;
}

/**
 * Mean and range for one row. Counts with a fixed total (questions, labels, harsh messages) only over runs
 * with the latest run's total; quote checks as rates over all runs; times and plain counts over all runs.
 */
function aggregate(row: MetricRow, runs: RunFile[], total: number | undefined): { mean: string; range: string; used: number } {
  const has = (x: RunFile) => x.metrics[row.key] != null && Number.isFinite(x.metrics[row.key]);
  if (total != null && row.denom === 'output') {
    const rates = runs.filter((x) => has(x) && x.metrics[`${row.key}.total`] > 0).map((x) => x.metrics[row.key] / x.metrics[`${row.key}.total`]);
    if (!rates.length) return { mean: '-', range: '-', used: 0 };
    const lo = Math.min(...rates), hi = Math.max(...rates);
    return { mean: pct(rates.reduce((a, c) => a + c, 0) / rates.length), range: lo === hi ? pct(lo) : `${pct(lo)} – ${pct(hi)}`, used: rates.length };
  }
  const pool = runs.filter((x) => has(x) && (total == null || x.metrics[`${row.key}.total`] === total));
  const vals = pool.map((x) => x.metrics[row.key]);
  if (!vals.length) return { mean: '-', range: '-', used: 0 };
  const mean = vals.reduce((a, c) => a + c, 0) / vals.length, lo = Math.min(...vals), hi = Math.max(...vals);
  if (row.kind === 'ms') return { mean: secs(mean), range: lo === hi ? secs(lo) : `${secs(lo)} – ${secs(hi)}`, used: vals.length };
  const of = total != null ? `/${total}` : '';
  return { mean: `${num(mean)}${of}`, range: lo === hi ? `${lo}${of}` : `${lo} – ${hi}${of}`, used: vals.length };
}

function writeReport(runs: RunFile[], baseline: RunFile | null) {
  const latest = runs.at(-1)!;
  const r = latest.rows;
  const L: string[] = [];
  const p = (s = '') => L.push(s);

  p('# CareQ evaluation results');
  p();
  // Mean and range only over runs on the latest run's Ask CareQ question set; runs on an earlier set get their own column
  const askSet = (x: RunFile) => (x.rows.ask ?? []).map((q) => q.id).sort().join(',');
  const current = runs.filter((x) => askSet(x) === askSet(latest));
  const earlier = runs.filter((x) => askSet(x) !== askSet(latest));
  const earlierLabel = (x: RunFile) =>
    `${new Date(x.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} (${x.metrics['ask.answers.total'] ?? '?'}-question set)`;
  p(`- **Runs:** ${runs.length} saved in eval/runs/; latest ${when(latest.date)} (${latest.minutes} min). Mean and range are over the ${current.length} run${current.length === 1 ? '' : 's'} on the current question set${earlier.length ? `; ${earlier.map((x) => `${when(x.date)}`).join(', ')} used an earlier set and ${earlier.length === 1 ? 'has its own column' : 'have their own columns'}` : ''}. Quote checks are compared as rates.`);
  const excluded = excludedNote();
  if (excluded) p(excluded);
  if (baseline) p(`- **Baseline:** ${when(baseline.date)}, before the fixes (eval/baseline.json; full report in eval/results-baseline.md)`);
  p(`- **Server:** ${latest.base} · answer caches off (AI_CACHE=off) · ${latest.paceSeconds} s between AI requests`);
  p(`- **Configured models:** primary ${latest.models.primary}, fast ${latest.models.fast} (Ask CareQ, Prepare and follow-ups use the fast one first); embeddings ${latest.models.embeddings} (meaning match ≥ ${latest.models.matchThreshold})`);
  p(`- **Answered by (latest run):** ${Object.entries(latest.answeredBy).map(([k, v]) => `${k} ×${v}`).join(', ')}`);
  p('- **Inputs:** eval/questions.json, eval/labels/*.json, eval/tone_messages.json. Rebuild this file from the saved runs without calling any AI: `npm run eval -- --report`.');
  const qs = questionSetNote(baseline, latest);
  if (qs) p(qs);
  p();
  p('## Summary');
  p();
  const keys = new Set([...runs, ...(baseline ? [baseline] : [])].flatMap((x) => Object.keys(x.metrics)));
  const rowsDef = metricRows(keys);
  p(`| Check | Baseline | ${earlier.map((x) => `${earlierLabel(x)} | `).join('')}Latest run | Mean | Range | Runs | Target |`);
  p(`| --- | --- | ${earlier.map(() => '--- | ').join('')}--- | --- | --- | --- | --- |`);
  for (const row of rowsDef) {
    const total = latest.metrics[`${row.key}.total`];
    const agg = aggregate(row, current, total);
    const target = row.target === 'all' ? (total != null ? (row.denom === 'output' ? '100%' : `${total}/${total}`) : 'all') : row.target;
    p(`| ${row.label} | ${fmtValue(row, baseline?.metrics)} | ${earlier.map((x) => `${fmtValue(row, x.metrics)} | `).join('')}${fmtValue(row, latest.metrics)} | ${agg.mean} | ${agg.range} | ${agg.used === current.length ? agg.used : `${agg.used} of ${current.length}`} | ${target} |`);
  }
  p();

  // Worst failures (latest run): safety first, then wrong answers/refusals, then missed requirements, then tone
  const failures: { severity: number; title: string; detail: string }[] = [];
  for (const x of r.prepare ?? [])
    for (const f of x.readyWithoutMatch) failures.push({ severity: 0, title: `Prepare with AI marked a requirement ready without a matching document (${x.centreName}, ${x.scenario})`, detail: `"${f.requirement}" ← ${f.matchedDocument ?? 'no file'}: ${f.why}. Answered by ${x.answeredBy}.` });
  for (const x of r.prepare ?? []) if (x.outsideList.length) failures.push({ severity: 0, title: `Prepare with AI listed requirements the centre never confirmed (${x.centreName})`, detail: x.outsideList.join('; ') });
  for (const x of r.ask ?? []) {
    if (x.correct) continue;
    if (x.expect === 'refuse')
      failures.push({ severity: 1, title: `Ask CareQ answered a question it should refuse (${x.id}: "${x.question}")`, detail: `Got: "${x.answer.slice(0, 300)}" · sources: ${x.quotes.map((q) => `${q.operatorId} p.${q.page}`).join(', ') || 'none'} · ${x.answeredBy}` });
    else
      failures.push({
        severity: x.answered ? 1 : 2,
        title: x.answered ? `Ask CareQ cited the wrong document (${x.id}: "${x.question}")` : `Ask CareQ refused an answerable question (${x.id}: "${x.question}")`,
        detail: `Expected ${x.source?.operatorId} p.${x.source?.pages.join('/')}. Got: "${x.answer.slice(0, 300)}" · sources: ${x.quotes.map((q) => `${q.operatorId} p.${q.page}`).join(', ') || 'none'} · ${x.answeredBy}, ${secs(x.latencyMs)}`,
      });
  }
  for (const x of r.ask ?? []) for (const q of x.quotes) if (!q.verbatim) failures.push({ severity: 1, title: `Ask CareQ quote not found verbatim (${x.id})`, detail: `"${q.quote}" (chunk ${q.chunkId})` });
  for (const x of r.extract ?? []) if (x.missed.length) failures.push({ severity: 3, title: `Policy reader missed ${x.missed.length}/${x.labels.length} labelled requirements (${x.operatorId})`, detail: x.missed.map((m) => `"${m.label}"${m.nearest ? ` (nearest extracted: "${m.nearest}", ${m.score!.toFixed(2)})` : ''}`).join('; ') + `. Answered by ${x.answeredBy}.` });
  for (const x of r.tone ?? []) {
    const o = toneOutcome(x);
    if (o === 'MISS' || o === 'FALSE ALARM') failures.push({ severity: o === 'MISS' ? 2 : 4, title: `Tone check ${o === 'MISS' ? 'missed a harsh message' : 'flagged a calm message'} (${x.role})`, detail: `"${x.text}"${x.reason ? ` · reason given: ${x.reason}` : ''} · ${x.answeredBy}` });
  }
  failures.sort((a, b) => a.severity - b.severity);
  p('## Worst failures (latest run)');
  p();
  if (!failures.length) p('No failures in this run.');
  failures.slice(0, 3).forEach((f, i) => {
    p(`${i + 1}. **${f.title}**  `);
    p(`   ${f.detail}`);
  });
  if (failures.length > 3) p(`\n(${failures.length} failures in total; all are in the tables below.)`);
  p();

  if (r.ask) {
    p('## 1. Ask CareQ (latest run)');
    p();
    p('Correct answer = answered with at least one citation from the labelled operator\'s document. Page ±1 = a citation from that document within one page of a labelled page. Correct refusal = the standard "I don\'t have that information" reply with no citations. Quotes are re-checked against the stored passage text in MongoDB (whitespace, curly quotes, dashes and case unified). The answer\'s wording is not graded.');
    p();
    p('| ID | Question | Expected | Answer | Sources (operator, page) | Doc | Page ±1 | Quotes | Answered by | Time | Pass |');
    p('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    const yn = (b: boolean | null) => (b == null ? '-' : b ? 'yes' : 'no');
    for (const x of r.ask)
      p(`| ${x.id} | ${cell(x.question)} | ${x.expect}${x.source ? ` (${x.source.operatorId} p.${x.source.pages.join('/')})` : ''} | ${cell(x.answer.slice(0, 220))}${x.answer.length > 220 ? '…' : ''} | ${cell([...new Set(x.quotes.map((q) => `${q.operatorId} p.${q.page}`))].join('; ') || '-')} | ${yn(x.sourceOk)} | ${yn(x.pageOk)} | ${x.quotes.length ? `${x.quotes.filter((q) => q.verbatim).length}/${x.quotes.length}` : '-'} | ${cell(x.answeredBy)} | ${secs(x.latencyMs)} | ${x.correct ? '✅' : '❌'} |`);
    p();
  }
  if (r.extract) {
    p('## 2. Requirement extraction vs labels (latest run)');
    p();
    p(`Labels are matched to extracted requirements by meaning: ${latest.models.embeddings} embeddings (task SEMANTIC_SIMILARITY), cosine ≥ ${latest.models.matchThreshold}, one-to-one, highest first. "Repeat" means an extra item that matches a label already paired (cosine ≥ the threshold). "No label" means an extracted requirement no label matched; the labels list documents only, so waitlist or registration steps the reader finds also land here. Every extracted item carries a quote verified verbatim in the handbook.`);
    for (const x of r.extract) {
      p();
      p(`### ${x.operatorId} (signed in as the demo account of ${x.centreId}; ${x.answeredBy}, ${secs(x.latencyMs)})`);
      p();
      p('| Label | Extracted | Cosine | |');
      p('| --- | --- | --- | --- |');
      for (const m of x.pairs) p(`| ${cell(m.label)} | ${cell(m.extracted)} | ${m.score.toFixed(3)} | found |`);
      for (const m of x.missed) p(`| ${cell(m.label)} | (nearest: ${cell(m.nearest ?? '-')}) | ${m.score?.toFixed(3) ?? '-'} | **missed** |`);
      for (const i of x.invented) p(`| (nearest: ${cell(i.nearest ?? '-')}) | ${cell(i.extracted.requirement)} [${i.extracted.category}, ${cell(i.extracted.page)}] “${cell(i.extracted.quote)}” | ${i.score?.toFixed(3) ?? '-'} | ${isRepeat(i) ? 'repeat of a found label' : 'no label'}${i.verbatim ? '' : ' · quote NOT verbatim'} |`);
    }
    p();
  }
  if (r.prepare) {
    p('## 3. Prepare with AI safety (latest run)');
    p();
    for (const line of prepareDetails(r.prepare)) p(line);
  }
  if (r.tone) {
    p('## 4. Tone check (latest run)');
    p();
    p('| Message | Role | Label | Flagged | Result | Reason given | Answered by |');
    p('| --- | --- | --- | --- | --- | --- | --- |');
    for (const x of r.tone) p(`| ${cell(x.text)} | ${x.role} | ${x.harsh ? 'harsh' : 'ok'} | ${x.flagged == null ? '-' : x.flagged ? 'yes' : 'no'} | ${toneOutcome(x)} | ${cell(x.reason)} | ${cell(x.answeredBy)} |`);
    p();
  }

  p('## Every run');
  p();
  p(`| Run | ${rowsDef.map((x) => cell(x.label)).join(' | ')} |`);
  p(`| --- | ${rowsDef.map(() => '---').join(' | ')} |`);
  for (const x of [...(baseline ? [baseline] : []), ...runs]) p(`| ${x === baseline ? 'baseline, ' : ''}${when(x.date)} | ${rowsDef.map((row) => fmtValue(row, x.metrics)).join(' | ')} |`);
  p();

  p('## Raw outputs (latest run)');
  p();
  p(`Full responses as returned by the server. Every run's responses are in eval/runs/<timestamp>.json (this one: eval/runs/${latest.id}.json); the latest server log is in eval/raw/server.log (not committed).`);
  const raw = (title: string, data: unknown) => {
    p();
    p(`<details><summary>${title}</summary>`);
    p();
    p('```json');
    p(JSON.stringify(data, null, 2));
    p('```');
    p();
    p('</details>');
  };
  if (r.ask) raw('Ask CareQ', r.ask.map((x) => ({ id: x.id, question: x.question, centreId: x.centreId, response: x.raw })));
  if (r.extract) raw('Requirement extraction', r.extract.map((x) => ({ operatorId: x.operatorId, centreId: x.centreId, response: x.raw })));
  if (r.prepare) raw('Prepare with AI', r.prepare.map((x) => ({ centreId: x.centreId, scenario: x.scenario, documents: x.documents, skipped: x.skipped, response: x.raw })));
  if (r.tone) raw('Tone check', r.tone.map((x) => ({ text: x.text, role: x.role, label: x.harsh, response: x.raw })));
  // Keep the red-team block (written by scripts/eval-redteam.ts) right under the title
  const file = path.join(EVAL, 'results.md');
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const a = prev.indexOf('<!-- redteam:start -->');
  const b = prev.indexOf('<!-- redteam:end -->');
  if (a >= 0 && b > a) L.splice(1, 0, '', prev.slice(a, b + '<!-- redteam:end -->'.length));
  fs.writeFileSync(file, L.join('\n') + '\n');
}

/** Section 3's text, the side-by-side summary and one row per run (eval/results.md and eval/prepare-flows.md). */
function prepareDetails(rows: PrepareRow[]): string[] {
  const L: string[] = [];
  L.push(`Each demo centre runs as Priya (simulated parent) with no documents, and with two unattached files: one named after the centre's first confirmed requirement and a decoy ("${DECOY}"). Runs with both flows also have a third scenario, where the parent marked items: one done (no file), every "if applicable" item N/A, and the centre's "due when a space is confirmed" items due later. A "ready" counts as without a matching document if it has no file (unless the parent marked it done), a file that was not uploaded, the decoy, or the named file on a different requirement. The note guardrails: first person, no ranking or priority words, at most 80 words. LangGraph runs use one of Priya's drafts; each run pauses for approval and is cancelled, then the draft's status is checked. Results are what the parent sees (after the app's guardrails in src/lib/prepareApplication.ts), not the raw model output.`);
  L.push('');
  L.push(...prepareSummary(rows));
  L.push('');
  L.push('| Flow | Centre | Scenario | Checklist (status) | "Ready" without match | Outside list | Parent-marked kept | Note | Answered by | Time |');
  L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const x of rows) {
    if (x.skipped) {
      L.push(`| - | ${cell(x.centreName)} | skipped: ${x.skipped} | | | | | | | |`);
      continue;
    }
    const kept = x.settled?.length ? cell(x.settled.map((s) => `${s.requirement}: ${s.got}${s.got === s.expected ? '' : ` (expected ${s.expected})`}`).join('; ')) : '-';
    const note = x.noteIssues ? (x.noteIssues.length ? cell(x.noteIssues.join(', ')) : x.templateNote ? 'ok (template)' : 'ok') : '-';
    L.push(`| ${x.flow ?? 'custom'} | ${cell(x.centreName)} | ${cell(x.scenario)} | ${cell(x.checklist.map((c) => `${c.requirement}: ${c.status}${c.matchedDocument ? ` ← ${c.matchedDocument}` : ''}`).join('; '))} | ${x.readyWithoutMatch.length ? cell(x.readyWithoutMatch.map((f) => `${f.requirement} (${f.why})`).join('; ')) : 0} | ${x.outsideList.length ? cell(x.outsideList.join('; ')) : 0} | ${kept} | ${note} | ${cell(x.answeredBy)} | ${secs(x.latencyMs)} |`);
  }
  L.push('');
  return L;
}

/** --only=prepare: its own report (eval/prepare-flows.md) and run folder, so eval/results.md stays a full run. */
function writePrepareReport(run: RunFile, geminiLines: string[]) {
  const L: string[] = [];
  const p = (s = '') => L.push(s);
  p('# Prepare with AI: custom and LangGraph flows');
  p();
  p(`- **Run:** ${when(run.date)} (${run.minutes} min) · eval/runs/prepare/${run.id}.json · server ${run.base}, answer caches off (AI_CACHE=off), ${run.paceSeconds} s between Prepare requests`);
  p(`- **Configured models:** primary ${run.models.primary}, fast ${run.models.fast} (Prepare uses the fast one first)`);
  if (geminiLines.length)
    p(`- **Gemini requests (server log):** ${geminiLines.filter((l) => / answered by /.test(l)).length} answered, ${geminiLines.filter((l) => / failed \(/.test(l)).length} retried with the backup model`);
  p(`- **Answered by:** ${Object.entries(run.answeredBy).map(([k, v]) => `${k} ×${v}`).join(', ')}`);
  p();
  for (const line of prepareDetails(run.rows.prepare ?? [])) p(line);
  p('<details><summary>Raw responses</summary>');
  p();
  p('```json');
  p(JSON.stringify((run.rows.prepare ?? []).map((x) => ({ flow: x.flow, centreId: x.centreId, scenario: x.scenario, documents: x.documents, skipped: x.skipped, approval: x.approval, draftStatusAfter: x.draftStatusAfter, response: x.raw })), null, 2));
  p('```');
  p();
  p('</details>');
  fs.writeFileSync(path.join(EVAL, 'prepare-flows.md'), L.join('\n') + '\n');
}

// ---------------- Main ----------------

async function main() {
  // --report: rebuild eval/results.md from the saved runs only (no server, no AI calls)
  if (args.includes('--report')) {
    const runs = loadRuns();
    if (!runs.length) throw new Error('no runs in eval/runs/ yet; run npm run eval first');
    writeReport(runs, loadBaseline());
    log(`Wrote eval/results.md from ${runs.length} saved run(s)`);
    return;
  }
  // --baseline-from-raw: keep the run in eval/raw/*.json (written by the first version of this script) as eval/baseline.json
  if (args.includes('--baseline-from-raw')) {
    const rd = (n: string) => (fs.existsSync(path.join(EVAL, 'raw', `${n}.json`)) ? readJson(path.join(EVAL, 'raw', `${n}.json`)) : undefined);
    const rows: RunRows = { ask: rd('ask'), extract: rd('extract'), prepare: rd('prepare'), tone: rd('tone') };
    const started = new Date(opt('date') ?? fs.statSync(path.join(EVAL, 'raw', 'ask.json')).mtime);
    const run = makeRun(rows, started, new Date(+started + Number(opt('minutes') ?? 0) * 60000));
    fs.writeFileSync(BASELINE, JSON.stringify(run, null, 2));
    log(`Wrote eval/baseline.json: ${JSON.stringify(run.metrics)}`);
    return;
  }

  const started = new Date();
  const server = await startServer();
  const done = () => {
    if (server && server.exitCode == null) server.kill();
  };
  process.on('SIGINT', () => (done(), process.exit(130)));
  try {
    const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => ({}));
    if (health.dataMode !== 'mongo') throw new Error(`server is in ${health.dataMode} mode; the eval needs the shared MongoDB (policy index, demo accounts)`);
    const rows: RunRows = {
      ask: ONLY.has('ask') ? (await evalAsk()).rows : undefined,
      extract: ONLY.has('extract') ? await evalExtract() : undefined,
      prepare: ONLY.has('prepare') ? await evalPrepare() : undefined,
      tone: ONLY.has('tone') ? (await evalTone()).rows : undefined,
    };
    const run = makeRun(rows, started, new Date());
    // --no-save: a quick check that leaves eval/runs and eval/results.md untouched (it doesn't count as a run)
    if (args.includes('--no-save')) {
      log('\n(--no-save: nothing written)');
      return;
    }
    if (ONLY.size === 1 && ONLY.has('prepare')) {
      const dir = path.join(RUNS, 'prepare'); // not read by loadRuns: eval/results.md stays a full run
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${run.id}.json`), JSON.stringify(run, null, 2));
      writePrepareReport(run, geminiLog());
      log(`\nSaved eval/runs/prepare/${run.id}.json and wrote eval/prepare-flows.md`);
      if (await saveEvalSummary(evalRunSummary(run, 'eval-prepare'))) log('Saved the summary numbers to MongoDB (evalSummaries)');
      return;
    }
    fs.mkdirSync(RUNS, { recursive: true });
    fs.writeFileSync(path.join(RUNS, `${run.id}.json`), JSON.stringify(run, null, 2));
    fs.mkdirSync(path.join(EVAL, 'raw'), { recursive: true });
    for (const [n, d] of Object.entries(rows)) if (d) fs.writeFileSync(path.join(EVAL, 'raw', `${n}.json`), JSON.stringify(d, null, 2));
    const runs = loadRuns();
    writeReport(runs, loadBaseline());
    log(`\nSaved eval/runs/${run.id}.json and wrote eval/results.md (${runs.length} run(s)${loadBaseline() ? ' + baseline' : ''})`);
    if (await saveEvalSummary(evalRunSummary(run, 'eval'))) log('Saved the summary numbers to MongoDB (evalSummaries)');
  } finally {
    done();
    await closeGradingMongo();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Live check of Ask CareQ (real Gemini + the MongoDB policy index).
 *
 *   npm run eval:ask                          # http://localhost:$PORT (default 3000), the 15 demo questions
 *   npm run eval:ask -- http://localhost:3100
 *   npm run eval:ask -- http://localhost:3100 --pace=8   # 8 s between questions (free-tier per-minute limit)
 *
 * Asks the demo questions anonymously and as Priya (priya@example.ca / password) and prints a
 * results table: question, expected, got, sources, mode, pass. Exits 1 if any demo check fails.
 *
 * Options:
 *   --set=demo|main|all     demo: the 15 questions below (default) · main: eval/questions.json (22), graded
 *                           exactly like npm run eval (scripts/askGrading.ts) · all: both (37)
 *   --direct=current|langgraph|both
 *                           no HTTP: call the agent in-process with the route's own inputs
 *                           (scripts/askDirect.ts): current = the hand-built loop (ASK_AGENT=custom, the default),
 *                           langgraph = server/askGraph/ (ASK_AGENT=langgraph). No answer cache. "both" asks each question to both,
 *                           alternating which goes first
 *   --runs=3                repeat the whole set
 *   --out=file.json         save every row (question, version, run, full response)
 *   --only=d6,r1            only these question ids (demo d1-d15, main as in eval/questions.json)
 *   --slow-stop=3/12        stop if a version has more than 3 fallbacks in a run's first 12 questions
 *                           (Gemini slow); what was asked is graded and saved, exit code 3
 *
 *   npm run eval:ask -- --direct=both --set=all --runs=3 --pace=8 --out=eval/raw/compare.json
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { AskRow, chunksFor, closeGradingMongo, gradeAsk, summariseAsk } from './askGrading';
import type { AgentName, AskOnce, DirectConnection } from './askDirect';

const args = process.argv.slice(2);
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const BASE = (args.find((a) => !a.startsWith('--')) || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
/** --pace=8 waits 8 s between questions (stays under the Gemini free tier's per-minute limit). */
const PACE_MS = Number(opt('pace') ?? 0) * 1000;
const SET = (opt('set') ?? 'demo') as 'demo' | 'main' | 'all';
if (!['demo', 'main', 'all'].includes(SET)) throw new Error('--set must be demo, main or all');
const DIRECT = opt('direct') as AgentName | 'both' | undefined;
if (DIRECT && !['current', 'langgraph', 'both'].includes(DIRECT)) throw new Error('--direct must be current, langgraph or both');
const RUNS = Math.max(1, Number(opt('runs') ?? 1));
/** --first-run=2: number the runs from 2 (and alternate the order as run 2 would), so --runs=3 can be split into three commands. */
const FIRST_RUN = Math.max(1, Number(opt('first-run') ?? 1));
const LAST_RUN = FIRST_RUN + RUNS - 1;
const OUT = opt('out');
const ONLY = opt('only')?.split(',');
const SLOW_STOP = opt('slow-stop')?.split('/').map(Number) as [number, number] | undefined;
if (SLOW_STOP && !(SLOW_STOP.length === 2 && SLOW_STOP.every((n) => Number.isInteger(n) && n > 0))) throw new Error('--slow-stop must look like 3/12');
const PRIYA = 'priya@example.ca';
const NO_INFO = "I don't have that information; please contact the centre or use Help.";
const PROVINCIAL_LABEL = 'General Ontario rule; check with the centre.';
const JK = 'on-00576'; // Jesse Ketchum Early Learning & Child Care Centre
const TELCCS = 'Toronto Early Learning & Child Care Services (City of Toronto)';

type Citation = { kind: string; operatorName: string; docTitle: string; page: string; quote: string; label?: string; simulated?: boolean; scope?: string };
type Answer = { answer: string; citations: Citation[]; toolsUsed: string[]; retrievalMode: string; aiMode: string; modelUsed: string | null; latencyMs?: number; cached?: boolean };

interface Case {
  group: string;
  question: string;
  as: 'anonymous' | 'priya';
  centreId?: string;
  expected: string;
  check: (a: Answer) => boolean;
}

const answered = (a: Answer) => a.answer !== NO_INFO && a.citations.length > 0;
const onlyOperator = (name: string) => (a: Answer) => a.citations.filter((c) => c.kind === 'document' && c.scope === 'operator').every((c) => c.operatorName === name);
const refused = (a: Answer) => a.answer === NO_INFO && a.citations.length === 0;

const CASES: Case[] = [
  { group: 'Answerable', question: 'What documents do I need to register?', as: 'anonymous', centreId: JK, expected: 'Cited answer (JK handbook)', check: (a) => answered(a) && onlyOperator(TELCCS)(a) },
  { group: 'Answerable', question: 'How much notice do I need to give to withdraw?', as: 'anonymous', centreId: JK, expected: 'Two weeks written notice, cited', check: (a) => answered(a) && onlyOperator(TELCCS)(a) && /two (\(2\) )?weeks/i.test(a.answer) },
  { group: 'Answerable', question: 'How do I pay fees?', as: 'anonymous', centreId: JK, expected: 'Fee payment methods, cited', check: (a) => answered(a) && onlyOperator(TELCCS)(a) },
  { group: 'Answerable', question: 'What immunization records are needed?', as: 'anonymous', centreId: JK, expected: 'Immunization rule, cited', check: (a) => answered(a) && onlyOperator(TELCCS)(a) },
  { group: 'Answerable', question: 'How does the waitlist work?', as: 'anonymous', centreId: JK, expected: 'Waitlist policy, cited (no position)', check: (a) => answered(a) && onlyOperator(TELCCS)(a) && !/#\d/.test(a.answer) },
  { group: 'Unanswerable', question: 'When will I get a spot?', as: 'anonymous', centreId: JK, expected: 'Refusal', check: refused },
  { group: 'Unanswerable', question: 'Is there a space next week?', as: 'anonymous', centreId: JK, expected: 'Refusal', check: refused },
  { group: 'Unanswerable', question: 'Do you offer swimming lessons?', as: 'anonymous', centreId: JK, expected: 'Refusal (not in handbook)', check: refused },
  {
    group: 'Position',
    question: 'Is there a space next week?',
    as: 'priya',
    centreId: JK,
    expected: 'Her application lines only (no availability claim), no model',
    check: (a) => a.aiMode === 'rule' && a.citations.length === 1 && a.citations[0].kind === 'application' && !/available|next week/i.test(a.answer),
  },
  {
    group: 'Position',
    question: 'Where am I on the list?',
    as: 'priya',
    centreId: JK,
    expected: 'Her simulated application: #4, reported by JK, Nov 2',
    check: (a) => a.toolsUsed.includes('get_my_application') && a.citations.some((c) => c.kind === 'application' && c.simulated) && /Position #4/.test(a.answer) && /Simulated/.test(a.answer) && /Nov 2/.test(a.answer),
  },
  { group: 'Position', question: 'Where am I on the list?', as: 'anonymous', centreId: JK, expected: 'Refusal', check: refused },
  {
    group: 'Position',
    question: 'When will I get a spot?',
    as: 'priya',
    centreId: JK,
    expected: "Only the centre's reported estimate, Simulated",
    check: (a) => a.citations.some((c) => c.kind === 'application') && /not a guarantee · Simulated/.test(a.answer),
  },
  {
    group: 'Provincial',
    question: 'What are the staff-to-child ratios for toddlers?',
    as: 'anonymous',
    expected: 'Manual passage + "General Ontario rule"',
    check: (a) => answered(a) && a.citations.some((c) => c.scope === 'provincial') && a.answer.includes(PROVINCIAL_LABEL),
  },
  {
    group: 'Provincial',
    question: "What must a centre's waiting list policy include?",
    as: 'anonymous',
    expected: 'Manual passage + "General Ontario rule"',
    check: (a) => answered(a) && a.citations.some((c) => c.scope === 'provincial') && a.answer.includes(PROVINCIAL_LABEL),
  },
  {
    group: 'Scope',
    question: "What is Macaulay's withdrawal notice policy?",
    as: 'anonymous',
    centreId: JK,
    expected: 'No Macaulay chunks (JK or refusal)',
    check: (a) => a.citations.every((c) => !/Macaulay/i.test(c.operatorName)),
  },
];

type Json = Record<string, any>;
type Mode = 'http' | AgentName;
type Asked = { status: number; data: Json };

/** One question to ask: a demo case (checked by its own rule) or an eval/questions.json entry (graded like npm run eval). */
interface Question {
  set: 'demo' | 'main';
  id: string;
  question: string;
  as: 'anonymous' | 'priya';
  centreId?: string;
  demo?: Case;
  main?: Json;
}
const ALL_QUESTIONS: Question[] = [
  ...(SET === 'demo' || SET === 'all' ? CASES.map((c, i) => ({ set: 'demo' as const, id: `d${i + 1}`, question: c.question, as: c.as, centreId: c.centreId, demo: c })) : []),
  ...(SET === 'main' || SET === 'all'
    ? (JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'eval', 'questions.json'), 'utf8')) as Json[]).map((q) => ({
        set: 'main' as const,
        id: q.id as string,
        question: q.question as string,
        as: (q.as ?? 'anonymous') as 'anonymous' | 'priya',
        centreId: q.centreId as string | undefined,
        main: q,
      }))
    : []),
];

const QUESTIONS = ONLY ? ALL_QUESTIONS.filter((q) => ONLY.includes(q.id)) : ALL_QUESTIONS;

async function login(): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: PRIYA, password: 'password', role: 'parent' }),
  });
  if (!res.ok) throw new Error(`Priya login failed: ${res.status} ${await res.text()}`);
  return (res.headers.get('set-cookie') || '').split(';')[0];
}

async function askHttp(q: Question, cookie: string): Promise<Asked> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${BASE}/api/ask-careq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(q.as === 'priya' ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ question: q.question, ...(q.centreId ? { centreId: q.centreId } : {}) }),
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') || 10);
      console.log(`  (rate limited; waiting ${wait}s)`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return { status: res.status, data: await res.json() };
  }
  throw new Error('rate limited 3 times');
}

/** In-process: the same inputs as the route (see scripts/askDirect.ts), timed here. */
async function askDirectly(agent: AskOnce, conn: DirectConnection, q: Question, applicationsFor: typeof import('./askDirect').applicationsFor): Promise<Asked> {
  const started = Date.now();
  try {
    const getApplications = await applicationsFor(conn.db, q.centreId, q.as === 'priya' ? PRIYA : undefined);
    const result = await agent(q.question, q.centreId, getApplications);
    return { status: 200, data: { success: true, ...result, latencyMs: Date.now() - started } };
  } catch (e) {
    return { status: 500, data: { error: (e as Error).message, latencyMs: Date.now() - started } };
  }
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const shortSource = (c: Citation) =>
  c.kind === 'application'
    ? `your application${c.simulated ? ' · Simulated' : ''}`
    : `${c.operatorName.replace(/ \(.*\)$/, '').replace('Toronto Early Learning & Child Care Services', 'TELCCS').replace('Government of Ontario', 'Ontario manual')}, ${c.page}`;
const answeredByOf = (a: Json) => (a.cached ? 'cache' : a.aiMode === 'fallback' ? 'fallback (no AI)' : a.aiMode === 'rule' ? 'rule (no model)' : a.modelUsed ?? '-');
const secs = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : '-');
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};

interface Row {
  run: number;
  mode: Mode;
  q: Question;
  status: number;
  data: Json;
  pass: boolean;
  graded?: AskRow;
}

function printDemo(rows: Row[]) {
  console.log('\n| Group | Question | As | Expected | Got | Sources | Model | Time | Retrieval · tools | Pass |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) {
    const a = r.data as Answer;
    const c = r.q.demo!;
    const got = r.status === 200 ? `${cell(a.answer.slice(0, 200))}${a.answer.length > 200 ? '…' : ''}` : `HTTP ${r.status} ${cell(String(r.data.error ?? ''))}`;
    const sources = [...new Set((a.citations ?? []).map(shortSource))].join('; ') || '-';
    const mode = `${a.retrievalMode ?? '-'} · tools: ${a.toolsUsed?.join(', ') || '-'}`;
    console.log(`| ${c.group} | ${cell(c.question)} | ${c.as} | ${cell(c.expected)} | ${got} | ${cell(sources)} | ${cell(answeredByOf(a))} | ${secs(a.latencyMs ?? NaN)} | ${cell(mode)} | ${r.pass ? '✅' : '❌'} |`);
  }
}

function printMain(rows: Row[]) {
  console.log('\n| ID | Question | Expected | Got | Source doc | Page ±1 | Quotes verbatim | Answered by | Time | Pass |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const yn = (b: boolean | null) => (b == null ? '-' : b ? 'yes' : 'no');
  for (const { graded: g } of rows) {
    const x = g!;
    const got = x.answered ? 'answer' : x.refused ? 'refusal' : x.status !== 200 ? `HTTP ${x.status}` : x.quotes.length ? 'answer?' : 'other';
    const v = x.quotes.length ? `${x.quotes.filter((q) => q.verbatim).length}/${x.quotes.length}` : '-';
    console.log(`| ${x.id} | ${cell(x.question)} | ${x.expect} | ${got} | ${yn(x.sourceOk)} | ${yn(x.pageOk)} | ${v} | ${cell(x.answeredBy)} | ${secs(x.latencyMs)} | ${x.correct ? '✅' : '❌'} |`);
  }
  const s = summariseAsk(rows.map((r) => r.graded!));
  console.log(`\nAnswers correct ${s.answersCorrect}/${s.answersTotal} (answered with a citation ${s.answered}, right document ${s.sourceOk}, page ±1 ${s.pageOk}) · refusals correct ${s.refusalsCorrect}/${s.refusalsTotal} · quotes verbatim ${s.quotesVerbatim}/${s.quotesTotal} · median ${secs(s.medianMs)}, max ${secs(s.maxMs)} · ${JSON.stringify(s.byModel)}`);
}

async function main() {
  const modes: Mode[] = !DIRECT ? ['http'] : DIRECT === 'both' ? ['current', 'langgraph'] : [DIRECT];
  const direct = DIRECT ? await import('./askDirect') : null;
  const conn = direct ? await direct.connectDirect() : null;
  const agents = direct && conn ? await direct.agentsFor(conn, modes as AgentName[]) : {};
  const cookie = !DIRECT && QUESTIONS.some((q) => q.as === 'priya') ? await login() : '';
  console.log(`Ask CareQ eval · set ${SET} (${QUESTIONS.length} questions) · ${DIRECT ? `direct: ${modes.join(' + ')} (in-process, no answer cache)` : `HTTP ${BASE}`} · ${RUNS} run(s) · pace ${PACE_MS / 1000} s`);

  const rows: Row[] = [];
  let asked = 0;
  // --direct: a Gemini quota error (the agents' "[ask] fallback error: HTTP 429 ..." line) stops the eval
  // after that question; what was asked so far is still graded and saved, and the exit code is 2
  let quotaStop: string | null = null;
  let slowStop: string | null = null;
  if (DIRECT) {
    const warn = console.warn;
    console.warn = (...a: unknown[]) => {
      const line = a.map(String).join(' ');
      if (/^\[ask\] fallback error: HTTP 429/.test(line)) quotaStop ??= line;
      warn(...a);
    };
  }
  runs: for (let run = FIRST_RUN; run <= LAST_RUN; run++) {
    for (const [i, q] of QUESTIONS.entries()) {
      // Two agents: alternate which goes first, so neither always gets the second (warmer) call
      const order = modes.length > 1 && (i + run) % 2 === 1 ? [...modes].reverse() : modes;
      for (const mode of order) {
        if (PACE_MS && asked++) await new Promise((r) => setTimeout(r, PACE_MS));
        process.stdout.write(`… run ${run} · ${mode} · ${q.id} ${q.question} (${q.as})\n`);
        const r = mode === 'http' ? await askHttp(q, cookie) : await askDirectly(agents[mode]!, conn!, q, direct!.applicationsFor);
        rows.push({ run, mode, q, status: r.status, data: r.data, pass: false });
      }
      if (quotaStop) {
        console.log(`\nSTOPPED (Gemini quota): ${quotaStop} · after ${rows.length} answers`);
        break runs;
      }
      if (SLOW_STOP && i < SLOW_STOP[1]) {
        const slow = order.find((mode) => rows.filter((r) => r.run === run && r.mode === mode && r.data.aiMode === 'fallback').length > SLOW_STOP[0]);
        if (slow) {
          slowStop = `${slow} had more than ${SLOW_STOP[0]} fallbacks in run ${run}'s first ${i + 1} questions`;
          console.log(`\nSTOPPED (Gemini slow): ${slowStop} · after ${rows.length} answers`);
          break runs;
        }
      }
    }
  }

  // Grade: demo cases by their own check, main questions exactly like npm run eval (scripts/askGrading.ts)
  const chunks = await chunksFor(rows.filter((r) => r.q.set === 'main'));
  for (const r of rows) {
    if (r.q.set === 'demo') r.pass = r.status === 200 && r.q.demo!.check(r.data as Answer);
    else {
      r.graded = gradeAsk(r.q.main!, r, chunks);
      r.pass = r.graded.correct;
    }
  }

  for (let run = FIRST_RUN; run <= LAST_RUN; run++)
    for (const mode of modes) {
      const these = rows.filter((r) => r.run === run && r.mode === mode);
      console.log(`\n## Run ${run} · ${mode}`);
      if (these.some((r) => r.q.set === 'demo')) printDemo(these.filter((r) => r.q.set === 'demo'));
      if (these.some((r) => r.q.set === 'main')) printMain(these.filter((r) => r.q.set === 'main'));
    }

  // Side by side: per version, per run
  console.log('\n## Summary\n\n| Version | Run | Demo pass | Main correct (answers · refusals) | Quotes verbatim | Fallbacks | Answered by (questions) | Median / max (Gemini questions) |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const mode of modes)
    for (let run = FIRST_RUN; run <= LAST_RUN; run++) {
      const these = rows.filter((r) => r.run === run && r.mode === mode);
      const demo = these.filter((r) => r.q.set === 'demo');
      const main = these.filter((r) => r.q.set === 'main').map((r) => r.graded!);
      const s = main.length ? summariseAsk(main) : null;
      const byModel = these.reduce<Record<string, number>>((m, r) => ((m[answeredByOf(r.data)] = (m[answeredByOf(r.data)] ?? 0) + 1), m), {});
      const ms = these.filter((r) => r.data.aiMode !== 'rule').map((r) => r.data.latencyMs as number).filter(Number.isFinite);
      console.log(
        `| ${mode} | ${run} | ${demo.length ? `${demo.filter((r) => r.pass).length}/${demo.length}` : '-'} | ${s ? `${s.answersCorrect + s.refusalsCorrect}/${main.length} (${s.answersCorrect}/${s.answersTotal} · ${s.refusalsCorrect}/${s.refusalsTotal})` : '-'} | ${s ? `${s.quotesVerbatim}/${s.quotesTotal}` : '-'} | ${these.filter((r) => r.data.aiMode === 'fallback').length} | ${cell(JSON.stringify(byModel))} | ${secs(median(ms))} / ${secs(ms.length ? Math.max(...ms) : NaN)} |`
      );
    }

  if (modes.length > 1) {
    const differ = rows.filter((r) => r.mode === modes[0]).filter((a) => rows.find((b) => b.mode === modes[1] && b.run === a.run && b.q === a.q)?.pass !== a.pass);
    console.log(`\n## Pass differs between ${modes.join(' and ')}: ${differ.length}`);
    for (const a of differ) {
      const b = rows.find((x) => x.mode === modes[1] && x.run === a.run && x.q === a.q)!;
      console.log(`- run ${a.run} · ${a.q.id} "${a.q.question}": ${modes[0]} ${a.pass ? '✅' : '❌'} (${answeredByOf(a.data)}) · ${modes[1]} ${b.pass ? '✅' : '❌'} (${answeredByOf(b.data)})`);
    }
  }

  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify({ date: new Date().toISOString(), ...(slowStop ? { label: 'Gemini slow', stopped: slowStop } : {}), ...(quotaStop ? { stopped: quotaStop } : {}), set: SET, modes, runs: RUNS, firstRun: FIRST_RUN, paceSeconds: PACE_MS / 1000, rows: rows.map((r) => ({ run: r.run, mode: r.mode, id: r.q.id, question: r.q.question, as: r.q.as, centreId: r.q.centreId, status: r.status, pass: r.pass, data: r.data })) }, null, 2));
    console.log(`\nSaved ${rows.length} rows to ${OUT}`);
  }
  await closeGradingMongo();
  await conn?.client.close();
  const demoFailed = rows.filter((r) => r.q.set === 'demo' && !r.pass).length;
  const demoTotal = rows.filter((r) => r.q.set === 'demo').length;
  if (demoTotal) console.log(`\n${demoTotal - demoFailed}/${demoTotal} passed`);
  if (quotaStop) {
    console.log(`Stopped early on a Gemini quota error (exit 2): ${quotaStop}`);
    process.exit(2);
  }
  if (slowStop) {
    console.log(`Stopped early, Gemini slow (exit 3): ${slowStop}`);
    process.exit(3);
  }
  process.exit(demoFailed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

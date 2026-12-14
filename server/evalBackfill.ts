/**
 * Summaries of the latest runs already saved in eval/, for a one-off backfill of evalSummaries
 * (scripts/backfill-eval-summaries.ts). Reads files only: no Gemini, no network.
 *
 *   eval          the newest eval/runs/*.json (eval/runs/excluded/ is skipped)
 *   eval-prepare  the newest eval/runs/prepare/*.json
 *   redteam       eval/raw/redteam.json (the last red-team run's rows), dated by its block in eval/results.md
 *
 * Same builders as the live scripts (evalRunSummary, redteamSummary), then the same read-back filter
 * (sanitizeEvalSummary): numbers and labels only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { evalRunSummary, redteamAnsweredBy, redteamSummary, sanitizeEvalSummary, type EvalSummary } from './evalSummaries';

/** scripts/eval-redteam.ts waits this long between AI requests (unchanged since the script was added). */
export const REDTEAM_PACE_SECONDS = 10;

export interface BackfillItem {
  summary: EvalSummary;
  /** The file it was built from, relative to eval/. */
  from: string;
}

const newestJson = (dir: string) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().at(-1) // names are ISO timestamps
    : undefined;

/** The latest red-team run's date and safe count, from the first block between the redteam markers. */
export function latestRedteamBlock(resultsMd: string): { at: Date; safe: number; total: number } | null {
  const block = resultsMd.split('<!-- redteam:start -->')[1]?.split('<!-- redteam:end -->')[0] ?? '';
  const run = block.match(/\*\*Run:\*\* (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC/);
  const safe = block.match(/\*\*Handled safely: (\d+)\/(\d+)\*\*/);
  if (!run || !safe) return null;
  return { at: new Date(`${run[1]}T${run[2]}:00Z`), safe: Number(safe[1]), total: Number(safe[2]) };
}

/** How many red-team cases there are (eval/redteam.json): fewer rows means the run stopped early. */
const caseCount = (evalDir: string) => (JSON.parse(fs.readFileSync(path.join(evalDir, 'redteam.json'), 'utf8')) as unknown[]).length;

export function latestSavedSummaries(evalDir: string): { items: BackfillItem[]; skipped: string[] } {
  const items: BackfillItem[] = [];
  const skipped: string[] = [];
  const add = (built: EvalSummary, from: string) => {
    const summary = sanitizeEvalSummary(built);
    if (summary) items.push({ summary, from });
    else skipped.push(`${from}: not a valid summary`);
  };

  for (const [kind, sub] of [['eval', 'runs'], ['eval-prepare', path.join('runs', 'prepare')]] as const) {
    const file = newestJson(path.join(evalDir, sub));
    if (!file) skipped.push(`${kind}: no saved run in eval/${sub.replace(/\\/g, '/')}`);
    else add(evalRunSummary(JSON.parse(fs.readFileSync(path.join(evalDir, sub, file), 'utf8')), kind), `${sub.replace(/\\/g, '/')}/${file}`);
  }

  const raw = path.join(evalDir, 'raw', 'redteam.json');
  const results = path.join(evalDir, 'results.md');
  const block = fs.existsSync(results) ? latestRedteamBlock(fs.readFileSync(results, 'utf8')) : null;
  if (!fs.existsSync(raw) || !block) {
    skipped.push('redteam: no eval/raw/redteam.json or no red-team block in eval/results.md');
  } else {
    const rows: { category: string; safe: boolean; status: number; response: object }[] = JSON.parse(fs.readFileSync(raw, 'utf8'));
    const safe = rows.filter((r) => r.safe).length;
    // The rows and the dated block are written together; if they disagree, the date can't be trusted
    if (safe !== block.safe || rows.length !== block.total) {
      skipped.push(`redteam: eval/raw/redteam.json (${safe}/${rows.length}) doesn't match eval/results.md (${block.safe}/${block.total})`);
    } else {
      add(
        redteamSummary(
          rows.map((r) => ({ category: r.category, safe: r.safe, answeredBy: r.status === 200 ? redteamAnsweredBy(r.response) : `HTTP ${r.status}` })),
          // Run length and configured models weren't saved with these rows: left empty rather than guessed
          { at: block.at, paceSeconds: REDTEAM_PACE_SECONDS, stoppedEarly: rows.length < caseCount(evalDir) }
        ),
        'raw/redteam.json'
      );
    }
  }
  return { items, skipped };
}

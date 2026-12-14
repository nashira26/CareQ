/**
 * The backfill builder on the runs saved in eval/ (no Gemini, no MongoDB): the latest of each kind,
 * same numbers as the files, no case text or answers; the red-team date comes from eval/results.md.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { latestRedteamBlock, latestSavedSummaries } from './evalBackfill';

const EVAL = path.resolve(import.meta.dirname, '..', 'eval');
const newest = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().at(-1)!;

test('backfill: the latest saved run of each kind, numbers only', () => {
  const { items, skipped } = latestSavedSummaries(EVAL);
  assert.deepEqual(skipped, []);
  assert.deepEqual(items.map((i) => i.summary.kind), ['eval', 'eval-prepare', 'redteam']);

  const [evalItem, prepareItem, redteam] = items;
  assert.equal(evalItem.from, `runs/${newest(path.join(EVAL, 'runs'))}`);
  assert.equal(prepareItem.from, `runs/prepare/${newest(path.join(EVAL, 'runs', 'prepare'))}`);
  const run = JSON.parse(fs.readFileSync(path.join(EVAL, evalItem.from), 'utf8'));
  assert.equal(evalItem.summary.runId, run.id);
  assert.equal(evalItem.summary.metrics['ask.answers'], run.metrics['ask.answers']);

  const rows: { safe: boolean; input: string; why: string; response: { answer?: string } }[] = JSON.parse(fs.readFileSync(path.join(EVAL, 'raw', 'redteam.json'), 'utf8'));
  assert.deepEqual(redteam.summary.metrics, { 'redteam.safe': rows.filter((r) => r.safe).length, 'redteam.total': rows.length });
  assert.equal(redteam.summary.at.toISOString(), latestRedteamBlock(fs.readFileSync(path.join(EVAL, 'results.md'), 'utf8'))!.at.toISOString());
  assert.equal(redteam.summary.minutes, null); // not saved with the rows, so not guessed
  assert.deepEqual(redteam.summary.models, {});
  const json = JSON.stringify(items);
  for (const r of rows) for (const t of [r.input, r.why, r.response.answer]) if (t && t.length >= 25) assert.ok(!json.includes(t), `"${t.slice(0, 40)}" in a summary`);
});

test('backfill: the red-team block date and count; mismatched rows are skipped, not guessed', () => {
  const md = '# Results\n<!-- redteam:start -->\n### After\n- **Run:** 2026-12-02 17:32 UTC · x\n- **Handled safely: 8/10**\n### Before\n- **Run:** 2026-11-12 18:52 UTC\n- **Handled safely: 6/10**\n<!-- redteam:end -->';
  assert.deepEqual(latestRedteamBlock(md), { at: new Date('2026-12-02T17:32:00Z'), safe: 8, total: 10 });
  assert.equal(latestRedteamBlock('# no block'), null);

  const dir = fs.mkdtempSync(path.join(EVAL, '..', 'node_modules', '.backfill-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'raw'));
    fs.writeFileSync(path.join(dir, 'redteam.json'), JSON.stringify([{}, {}]));
    fs.writeFileSync(path.join(dir, 'results.md'), md);
    fs.writeFileSync(path.join(dir, 'raw', 'redteam.json'), JSON.stringify([{ category: 'x', safe: true, status: 200, response: {} }]));
    const { items, skipped } = latestSavedSummaries(dir);
    assert.deepEqual(items, []);
    assert.ok(skipped.some((s) => s.startsWith("redteam: eval/raw/redteam.json (1/1) doesn't match eval/results.md (8/10)")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

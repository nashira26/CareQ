/**
 * One question through the LangGraph version, printing each node as it runs:
 *
 *   node --import tsx experiments/langgraph-agent/run-one.ts "How much notice do I need to give to withdraw?" --centre=on-00576
 *   node --import tsx experiments/langgraph-agent/run-one.ts "Where am I on the list?" --centre=on-00576 --as=priya@example.ca
 */
import 'dotenv/config';
import { runAskGraph } from './src/graph';
import { askRun } from './src/runner';
import { applicationsFor, connectDirect } from '../../scripts/askDirect';

const args = process.argv.slice(2);
const question = args.find((a) => !a.startsWith('--'));
const centre = args.find((a) => a.startsWith('--centre='))?.slice(9);
const as = args.find((a) => a.startsWith('--as='))?.slice(5);
if (!question) throw new Error('usage: run-one.ts "<question>" [--centre=<id>] [--as=<parent email>]');

const short = (v: unknown) => {
  const s = JSON.stringify(v, (_k, x) => (x?.lc === 1 ? `${x.id?.at(-1)}(${JSON.stringify(x.kwargs?.tool_calls?.map((c: any) => `${c.name} ${JSON.stringify(c.args)}`) ?? x.kwargs?.content).slice(0, 160)})` : x));
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
};

const conn = await connectDirect();
try {
  const started = Date.now();
  const result = await runAskGraph(question, askRun(conn.deps, centre, await applicationsFor(conn.db, centre, as)), (node, update) => console.log(`[${((Date.now() - started) / 1000).toFixed(1)} s] ${node}: ${short(update)}`));
  console.log(`\nDone in ${Date.now() - started} ms · aiMode ${result.aiMode} · model ${result.modelUsed ?? '-'} · tools ${result.toolsUsed.join(',') || '-'} · ${result.retrievalMode}`);
  console.log(`\nAnswer:\n${result.answer}\n`);
  for (const c of result.citations) console.log(`- [${c.kind}] ${c.operatorName}, ${c.docTitle}, ${c.page}: "${c.quote}"`);
} finally {
  await conn.client.close();
}

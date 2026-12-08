/**
 * One-off check before building the graph: does @langchain/google-genai (on @google/generative-ai)
 * really send thinkingLevel, and does a 2-turn tool call work (thought signatures sent back)?
 *
 *   node --import tsx experiments/langgraph-agent/spike-thinking.ts      (from the repo root)
 *
 * Records the raw request settings and the response of every Gemini call (API key never logged).
 * Uses the live SYSTEM_INSTRUCTION, TOOL_DECLARATIONS, parseModelAnswer and finaliseAnswer.
 */
import 'dotenv/config';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { GoogleGenAI } from '@google/genai';
import { SYSTEM_INSTRUCTION, TOOL_DECLARATIONS, parseModelAnswer, finaliseAnswer, type AskPassage } from '../../server/askAgent';

// Same resolution as modelsFor('ask-careq') in server.ts (FAST_FIRST: the fallback model goes first)
const MODEL = process.env.GEMINI_MODEL_ASK_CAREQ || process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
const KEY = process.env.GEMINI_API_KEY!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- Record every request to Gemini ----------
type Rec = { label: string; url: string; status: number; ms: number; request: any; response: any };
const recs: Rec[] = [];
let label = '';
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: any, init?: any) => {
  const url = String(typeof input === 'string' ? input : input?.url ?? input);
  if (!url.includes('generativelanguage.googleapis.com')) return realFetch(input, init);
  const started = Date.now();
  const res = await realFetch(input, init);
  const ms = Date.now() - started;
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  const json = await res.clone().json().catch(() => null);
  const parts = (c: any) =>
    (c?.parts ?? []).map((p: any) =>
      Object.keys(p)
        .map((k) => (k === 'text' ? `text(${p.text.length} chars)` : k === 'thoughtSignature' ? 'thoughtSignature' : k === 'functionCall' ? `functionCall(${p.functionCall.name} ${JSON.stringify(p.functionCall.args)})` : k === 'functionResponse' ? `functionResponse(${p.functionResponse.name}, keys: ${Object.keys(p.functionResponse.response ?? {})})` : k))
        .join('+')
    );
  recs.push({
    label,
    url: url.replace(/key=[^&]+/, 'key=REDACTED'),
    status: res.status,
    ms,
    request: body && {
      generationConfig: body.generationConfig ?? body.config,
      toolConfig: body.toolConfig,
      tools: body.tools?.map((t: any) => (t.functionDeclarations ?? []).map((f: any) => ({ name: f.name, schemaFields: Object.keys(f).filter((k) => k !== 'name' && k !== 'description') }))).flat(),
      systemInstruction: body.systemInstruction ? `${(body.systemInstruction.parts?.[0]?.text ?? '').length} chars` : 'NOT SENT',
      contents: body.contents?.map((c: any) => `${c.role}: ${parts(c).join(', ')}`),
    },
    response: json?.error ? { error: json.error.message } : { usage: json?.usageMetadata, parts: parts(json?.candidates?.[0]?.content), finishReason: json?.candidates?.[0]?.finishReason },
  });
  return res;
};

// ---------- Same tools and first message as runAskAgent ----------
const lcTools = TOOL_DECLARATIONS.map((d) => ({ type: 'function' as const, function: { name: d.name!, description: d.description!, parameters: d.parametersJsonSchema as any } }));
const QUESTION = 'How much notice do I need to give to withdraw?';
const firstMessages = (): BaseMessage[] => [
  new SystemMessage(SYSTEM_INSTRUCTION),
  new HumanMessage(`The user is on a centre page; search_documents covers that centre.\n\nQuestion: ${QUESTION}`),
];
// A real handbook passage (TELCCS parent handbook, PDF p.53), as search_documents would return it
const PASSAGE: AskPassage = {
  chunkId: 'spike#p53',
  text: 'Withdrawal from Care. Clients are required to give two (2) weeks written notice when withdrawing their child/children from care.',
  heading: 'WITHDRAWAL FROM CARE',
  page: 53,
  docTitle: 'Parent Handbook',
  sourceUrl: null,
  sourceNote: null,
  retrieved: null,
  operatorId: 'toronto-early-learning-child-care-services',
  operatorName: 'Toronto Early Learning & Child Care Services (City of Toronto)',
  scope: 'operator',
  score: 0.88,
  matchedBy: 'vector',
};

const model = (thinkingConfig?: object) =>
  new ChatGoogleGenerativeAI({ model: MODEL, apiKey: KEY, temperature: 0, maxRetries: 0, ...(thinkingConfig ? { thinkingConfig: thinkingConfig as any } : {}) });

async function turn1(name: string, thinkingConfig?: object) {
  label = name;
  const t = Date.now();
  try {
    const ai = (await model(thinkingConfig).bindTools(lcTools, { tool_choice: 'auto' }).invoke(firstMessages())) as AIMessage;
    return { ai, ms: Date.now() - t, error: null as string | null };
  } catch (e) {
    return { ai: null, ms: Date.now() - t, error: (e as Error).message.slice(0, 300) };
  }
}

async function main() {
  console.log(`Model: ${MODEL} · @langchain/google-genai 2.3.8 on @google/generative-ai 0.24.1 · maxRetries 0\n`);

  // Control: the app's own SDK with the same setting
  label = 'control: @google/genai, thinkingLevel LOW';
  const g = new GoogleGenAI({ apiKey: KEY });
  let t = Date.now();
  await g.models.generateContent({
    model: MODEL,
    contents: [{ role: 'user', parts: [{ text: `The user is on a centre page; search_documents covers that centre.\n\nQuestion: ${QUESTION}` }] }],
    config: { systemInstruction: SYSTEM_INSTRUCTION, temperature: 0, thinkingConfig: { thinkingLevel: 'LOW' as any }, tools: [{ functionDeclarations: TOOL_DECLARATIONS }], toolConfig: { functionCallingConfig: { mode: 'AUTO' as any } } },
  });
  console.log(`control done in ${Date.now() - t} ms`);
  await sleep(3000);

  // Is thinkingLevel forwarded? An invalid value must be rejected by the API if it is.
  const bogus = await turn1('LangChain, thinkingLevel "NOT_A_LEVEL" (must fail if forwarded)', { thinkingLevel: 'NOT_A_LEVEL' });
  console.log(`invalid level: ${bogus.error ? `rejected: ${bogus.error}` : 'ACCEPTED (so the field is not forwarded)'}`);
  await sleep(3000);
  const high = await turn1('LangChain, thinkingLevel HIGH', { thinkingLevel: 'HIGH' });
  console.log(`HIGH turn 1: ${high.ms} ms ${high.error ?? ''}`);
  await sleep(3000);
  const none = await turn1('LangChain, no thinkingConfig (model default)');
  console.log(`default turn 1: ${none.ms} ms ${none.error ?? ''}`);
  await sleep(3000);

  // The real run: LOW, turn 1 (tool call) then turn 2 (answer from the tool result)
  const low = await turn1('LangChain, thinkingLevel LOW, turn 1', { thinkingLevel: 'LOW' });
  console.log(`LOW turn 1: ${low.ms} ms ${low.error ?? ''}`);
  if (!low.ai) throw new Error('turn 1 failed');
  const call = low.ai.tool_calls?.[0];
  console.log(`  tool call: ${call ? `${call.name}(${JSON.stringify(call.args)}) id=${call.id}` : 'NONE'}`);
  console.log(`  signature kept on the AIMessage: ${JSON.stringify(Object.keys(low.ai.additional_kwargs ?? {}))} · content blocks: ${Array.isArray(low.ai.content) ? low.ai.content.map((b: any) => b.type).join(',') : typeof low.ai.content}`);
  if (!call) throw new Error('no tool call on turn 1');
  await sleep(3000);

  label = 'LangChain, thinkingLevel LOW, turn 2';
  const result = { passages: [{ chunkId: PASSAGE.chunkId, source: `${PASSAGE.operatorName}, ${PASSAGE.docTitle}, PDF p.53`, heading: PASSAGE.heading, text: PASSAGE.text }] };
  t = Date.now();
  const ai2 = (await model({ thinkingLevel: 'LOW' })
    .bindTools(lcTools, { tool_choice: 'none' })
    .invoke([...firstMessages(), low.ai, new ToolMessage({ tool_call_id: call.id!, name: call.name, content: JSON.stringify({ result }) })])) as AIMessage;
  const ms2 = Date.now() - t;
  const text = ai2.text;
  console.log(`LOW turn 2: ${ms2} ms · text: ${text.slice(0, 400)}`);
  const parsed = parseModelAnswer(text);
  console.log(`  parseModelAnswer: ${parsed === null ? 'UNPARSEABLE' : `${parsed.length} sentence(s)`}`);
  if (parsed) {
    const fin = finaliseAnswer(QUESTION, parsed, new Map([[PASSAGE.chunkId, PASSAGE]]), null);
    console.log(`  finaliseAnswer: ${JSON.stringify(fin.answer)} · ${fin.citations.length} verified citation(s)`);
  }

  console.log('\n===== Raw request settings and responses =====');
  for (const r of recs) console.log(`\n## ${r.label}\nPOST ${r.url} -> HTTP ${r.status} in ${r.ms} ms\nrequest: ${JSON.stringify(r.request, null, 1)}\nresponse: ${JSON.stringify(r.response, null, 1)}`);
}

main().catch((e) => {
  console.error(e);
  console.log('\n===== Recorded so far =====');
  for (const r of recs) console.log(`\n## ${r.label} -> HTTP ${r.status} in ${r.ms} ms\n${JSON.stringify(r.request?.generationConfig)}\n${JSON.stringify(r.response)}`);
  process.exit(1);
});

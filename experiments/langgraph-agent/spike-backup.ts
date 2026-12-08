// Same LOW check on the backup model (GEMINI_MODEL): thought tokens and time, LOW vs model default.
import 'dotenv/config';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { SYSTEM_INSTRUCTION, TOOL_DECLARATIONS } from '../../server/askAgent';
const MODEL = process.env.GEMINI_BACKUP_MODEL_ASK_CAREQ || process.env.GEMINI_MODEL || 'gemini-3.5-flash';
const tools = TOOL_DECLARATIONS.map((d) => ({ type: 'function' as const, function: { name: d.name!, description: d.description!, parameters: d.parametersJsonSchema as any } }));
const msgs = [new SystemMessage(SYSTEM_INSTRUCTION), new HumanMessage('The user is on a centre page; search_documents covers that centre.\n\nQuestion: How much notice do I need to give to withdraw?')];
for (const tc of [{ thinkingLevel: 'LOW' }, undefined]) {
  const m = new ChatGoogleGenerativeAI({ model: MODEL, apiKey: process.env.GEMINI_API_KEY, temperature: 0, maxRetries: 0, ...(tc ? { thinkingConfig: tc as any } : {}) });
  const t = Date.now();
  const r: any = await m.bindTools(tools, { tool_choice: 'auto' }).invoke(msgs);
  console.log(`${MODEL} ${tc ? 'LOW' : 'default'}: ${Date.now() - t} ms · thought tokens ${r.usage_metadata?.output_token_details?.reasoning ?? JSON.stringify(r.response_metadata?.usageMetadata?.thoughtsTokenCount ?? r.usage_metadata)} · ${r.tool_calls?.map((c: any) => c.name).join(',') || 'text'}`);
  await new Promise((res) => setTimeout(res, 3000));
}

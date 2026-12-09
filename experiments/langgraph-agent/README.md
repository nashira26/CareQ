# LangGraph Ask CareQ (experiment)

**Draft: results for runs 2–3 pending.**

Experiment, in progress, not deployed; compares a LangGraph version of Ask CareQ with the hand-built agent.

LangSmith tracing is disabled; no data is sent outside the app (other than the Gemini requests both versions make). LangChain only traces when `LANGSMITH_TRACING`, `LANGCHAIN_TRACING` or their `_V2` forms are set to `true`; none is set or read here, and the parity tests run the graph with all network calls blocked.

The live app still uses `runAskAgent` (`server/askAgent.ts`). This folder has its own `package.json`; run `npm install` here, then `npm test` (parity tests with fake models, no Gemini calls). More detail on each finding is in [NOTES.md](NOTES.md).

## What was compared, and how

Ask CareQ answers a parent's question from the centre's handbook, with a quote for every fact. The hand-built version is a plain loop: ask Gemini, run the tools it asks for (at most 2 calls), check the answer, and fall back to a non-AI answer if anything fails within 15 s. The LangGraph version does the same steps as a graph: classify → agent → tools → check, with fallback.

To make the comparison about the loop and nothing else:

- **Same functions.** Both versions call the same CareQ code for every step that matters: the queue and prediction rules, the document search, the answer check that drops any sentence whose quote isn't word for word in the passage, and the non-AI fallback. Only the loop around them differs.
- **Same model and settings.** gemini-3.5-flash-lite, temperature 0, low thinking, the backup gemini-3.5-flash on the same rule, the same 5 s / 10 s / 15 s limits, no answer cache.
- **Same questions.** The 15 demo questions and the 22 from `eval/questions.json`, graded by the same code as `npm run eval`.
- **Order alternated.** Each question goes to both versions back to back, and which one goes first alternates from question to question, so neither always gets the warmer or quieter moment.
- **Checked offline first.** 21 parity tests play the same scripted Gemini replies to both versions and require the same answer, the same sequence of model calls and the same fallback log line.

Before the comparison, the refactor that made this possible was checked against the previous commit over HTTP (2026-12-09): both gave 15/15 demo checks and 21/22 on the main questions. The in-process mode used here gave 15/15 and 20/22 on its own run, within normal variation.

## The code

Counting only the loop, not the CareQ functions both versions share:

| | Hand-built | LangGraph |
| --- | --- | --- |
| Files | 2 (part of `askAgent.ts`, part of `askWiring.ts`) | 3 (`state.ts`, `nodes.ts`, `graph.ts`) |
| Lines, all | 136 | 396 |
| Lines of code (no blanks or comments) | 126 | 257 |
| Comment lines | 7 | 107 |
| Characters of code (spaces removed) | 6,022 | 11,354 |
| Model setup | the app's shared Gemini call (not counted) | 14 lines in `runner.ts` |
| New dependencies | none | 4 pinned (`@langchain/langgraph` 1.7.7, `@langchain/core` 1.5.2, `@langchain/google-genai` 2.3.8, `zod` 4.6.7, required by LangGraph); 24 packages, 65 MB installed, including a second Google SDK and `langsmith` |

The graph has about twice the code. The extra goes to: declaring the state and how each field is merged (40 lines), the routing functions between nodes, converting to and from LangChain's message types, and the backup-model rule, which the hand-built version keeps in its model wrapper and the graph has to repeat inside the agent node. The graph's comment count is high because it was written to be explained; compare the code lines.

### The same step in each

The snippets are shortened; the full code is in the files named.

**Deciding what happens next.** The hand-built version is a `for` loop with `continue` and `return`; the graph names each step and writes the choices as edges.

```ts
// Hand-built (askAgent.ts)
for (let turn = 0; turn <= MAX_TOOL_CALLS + 1; turn++) {
  const noMoreTools = toolCalls >= MAX_TOOL_CALLS;
  const { response } = await withDeadline(model({ contents, config: { /* tools AUTO or NONE */ } }, deadline), deadline);
  const calls = noMoreTools ? [] : response.functionCalls ?? [];
  if (!calls.length) { /* parse, maybe nudge and continue, else finalise and return */ }
  /* run the tools, append their results to contents */
}
```

```ts
// LangGraph (graph.ts)
const afterAgent = (s) => (s.fallbackReason ? 'fallback' : pendingCalls(s).length ? 'tools' : 'check');
new StateGraph(AskState)
  .addNode('agent', agent).addNode('tools', tools).addNode('check', check) /* … */
  .addConditionalEdges('agent', afterAgent, ['tools', 'check', 'fallback'])
  .addConditionalEdges('check', afterCheck, ['agent', 'fallback', END]);
```

**The nudge** (one more search after "no information"). Hand-built: push a message and `continue` the loop. Graph: the check node returns a state change, and its edge sends the question back to the agent.

```ts
// Hand-built
nudged = true;
contents.push({ role: 'user', parts: [{ text: 'Those passages may use different words. …' }] });
continue;
```

```ts
// LangGraph (nodes.ts, check)
return { nudged: true, messages: [new HumanMessage(NUDGE_TEXT)] };
// graph.ts: afterCheck -> no result, no fallback -> 'agent'
```

**Giving a tool result back to Gemini.** Hand-built sends the result as an object; LangChain only takes text, so the graph sends it as a JSON string (finding 2 below).

```ts
// Hand-built
parts.push({ functionResponse: { name: call.name, id: call.id, response: { result } } });
```

```ts
// LangGraph
messages.push(new ToolMessage({ tool_call_id: call.id, name: call.name, content: JSON.stringify(result) }));
```

## What we found in LangChain's Gemini connector

1. **The timeout signal is ignored.** The connector accepts a cancel signal but doesn't stop the request with it: a call given 300 ms ran for 35.7 s. Ask CareQ needs every turn to stop at 5 s, so the graph races each turn against its own timer, as the hand-built version does. The abandoned request still runs in the background and may still count against the quota.
2. **Tool results reach Gemini as escaped text.** The connector wraps each tool result as one JSON string, so Gemini sees the handbook passages with `\"` for quotes and `\n` for line breaks, where the hand-built version sends plain structured data. If Gemini copies a quote with the backslashes, the server's word-for-word check drops that sentence. The comparison counts these "quote not found" drops for each version.
3. **It runs on an older Google SDK.** The connector is built on `@google/generative-ai` 0.24.1; the app uses `@google/genai` 2.x. So any difference between the versions may come from the SDK as well as from the graph. It also sends the tool schema in an older format, and retries rate-limit errors up to 6 times unless told not to (the graph sets `maxRetries: 0`).

## Run 1 — reported separately: "Gemini slow: 29 fallbacks"

On 2026-12-09 Gemini was slow: flash-lite took longer than 5 s on most questions, and the backup ran out of quota (see below). 29 of 74 answers fell back to the non-AI answer, so this run measures Gemini's speed more than the two loops. It is kept (`eval/raw/stage2-run1-gemini-slow.json`) but is not used for the ranges.

| | Hand-built | LangGraph |
| --- | --- | --- |
| Demo checks | 15/15 | 15/15 |
| Answers (12) | 11/12 | 11/12 |
| Refusals (10) | 9/10 | 9/10 |
| Quotes word for word | 22/22 | 20/20 |
| Fallbacks (of 37) | 13 (8 timeout, 5 error) | 16 (11 timeout, 5 error) |
| Answered by the backup model | 0 | 0 |
| Sentences dropped, "quote not found" | 0 | 1 |
| Median / max time | 6.8 s / 16.4 s | 9.1 s / 15.4 s |

The two versions differed on 11 questions, in both directions, each time because one got a slow reply and fell back while the other didn't.

## The backup model's quota, and the new log line

The "error" fallbacks in run 1 turned out to be the backup model refusing with HTTP 429: on the free tier, gemini-3.5-flash allows 20 requests a day, and the slow run used them up. Neither version said so anywhere, so the parent sees a non-AI answer and the logs show nothing. This affects the live app too whenever flash-lite is slow (README, Next steps).

Both versions now write one line per fallback, with the type of failure only, never the question or the answer:

```
[ask] fallback timeout: timeout
[ask] fallback error: HTTP 429 (gemini-3.5-flash)
[ask] fallback error: tool limit          (the r9 bug)
[ask] fallback error: unreadable answer
```

The parity tests check that both versions write the same line, and the eval now stops at the first HTTP 429.

## Results, runs 2–3

Each run starts only if one test question per version answers within 3 s with no fallback; any HTTP 429 stops it.

| | Hand-built, run 2 | Hand-built, run 3 | LangGraph, run 2 | LangGraph, run 3 |
| --- | --- | --- | --- | --- |
| Demo checks | | | | |
| Answers (12) | | | | |
| Refusals (10) | | | | |
| Quotes word for word | | | | |
| Fallbacks (of 37) | | | | |
| Answered by the backup model | | | | |
| Sentences dropped, "quote not found" | | | | |
| r9 (`tool limit`) seen | | | | |
| Median / max time | | | | |

Questions where the two versions differed:

| Run | Question | Hand-built | LangGraph |
| --- | --- | --- | --- |
| | | | |

Ranges over runs 2–3:

| | Hand-built | LangGraph |
| --- | --- | --- |
| Main questions correct | | |
| Fallbacks | | |
| Median time | | |

## What LangGraph made easier

_To fill in after runs 2–3._

## What it hid, or made harder

- **The backup-model rule exists twice.** The hand-built version keeps it in one place, its model wrapper (`createAskModel`). The graph has to repeat it inside the agent step, because the step needs to know which model it is on. The two copies could drift apart; today the parity tests are what keep them the same.

_More to fill in after runs 2–3._

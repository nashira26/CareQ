# LangGraph.js version of Ask CareQ: experiment notes

**Status (2026-12-08):** the graph is complete and passes 19 parity tests against the live agent, using fake models. It has **not been compared on real Gemini yet**: the free-tier daily quota for `gemini-3.5-flash` ran out on 2026-12-08. **Not deployed:** the live `/api/ask-careq` still runs `runAskAgent` (`server/askAgent.ts`).

## What it is

The same agent, written as a LangGraph graph: `classify → agent ⇄ tools → check → END`, with a `fallback` node. Each node is a thin shell around the live functions:

| Node | Live code it calls |
| --- | --- |
| classify | `answerQueueQuestion` (the code rules `isPredictionQuestion` and `isQueueQuestion`) |
| agent | the same `SYSTEM_INSTRUCTION`, `TOOL_DECLARATIONS`, temperature 0, low thinking, 5 s per turn, and the backup model rule from `createAskModel` |
| tools | `retrieveForAsk` (centre scope from the server), the parent's application lookup, `passageForModel` |
| check | `parseModelAnswer` and `finaliseAnswer` (verbatim quotes, off-topic sentences dropped, `fromApplication` rule), plus the nudge |
| fallback | `askFallback` |

The graph decides the order of the steps. The existing code decides what each step does.

## Findings so far

**Any difference in the comparison may come from the SDK, not only from the graph.** `@langchain/google-genai` 2.3.8 is built on the older `@google/generative-ai` 0.24.1, not on `@google/genai` (2.32), which the app uses. The two SDKs send different requests and handle cancellation differently (see 2 and 3).

1. **`thinkingLevel` is forwarded.** Checked on 2026-12-07 in three ways. An invalid value is rejected by the API with HTTP 400 (`Invalid value at 'generation_config.thinking_config.thinking_level'`). HIGH used 163 thinking tokens where LOW used 0. And the request body shows `"thinkingConfig": {"thinkingLevel": "LOW"}`. Thought signatures are sent back on turn 2, and turn 2 returns HTTP 200. Details: `spike-thinking.ts`.
2. **The timeout signal is ignored.** The wrapper accepts an `AbortSignal` but never stops the request with it: a 300 ms signal let a call run for **35.7 s** (2026-12-08). The app's SDK honours the signal. Fix: the agent node races each turn against its own timer, as the server's `callModel` does. After the fix, a slow turn was cut off at exactly 5.0 s. Side effect: an abandoned request keeps running in the background, and may still count against the quota.
3. **Tool results reach Gemini as escaped JSON text.** LangChain wraps a tool message's content as `functionResponse.response = { result: "<string>" }`. The live code sends `{ result: <object> }`. So in the graph, Gemini sees each passage inside a JSON string, with `\"` for quotes and `\n` for line breaks. Risk: if Gemini copies a quote with the backslashes, the verbatim check drops that sentence ("quote not found"). We kept this format, so the comparison measures it: count the "quote not found" drops in each version.
4. **Smaller differences in the request.** The tool schema is sent as `parameters` (an OpenAPI subset, with `additionalProperties` removed) instead of `parametersJsonSchema`. `stopSequences: []` is added. The system prompt is still sent separately as `systemInstruction`. Low risk for our two small schemas.
5. **Hidden retries.** By default, LangChain retries a 429 up to 6 times with backoff, which would eat the 15 s budget and hide the switch to the backup model. The graph sets `maxRetries: 0` and uses the live rule: our timeout, HTTP 429 or 503 → retry once on the backup. The wrapper keeps Google's `.status` on the error, but renames rate-limit errors (`RateLimitQuotaExhaustedError` / `RateLimitCapacityError`).
6. **The r9 bug exists in both versions.** When Gemini answers the last turn (tools off) with another tool call, both versions show the fallback passages instead of the refusal. The parity tests reproduce it; see README Next steps.
7. **The backup model's free-tier quota is 20 requests a day** (2026-12-09). In run 1 of the comparison Gemini was slow: flash-lite timed out on most questions, so the backup (flash) was tried about 30 times. After about 20, every backup call returned HTTP 429, and both versions showed the non-AI fallback ("error"). Neither version logged why, so the quota watchdog (which only saw the primary's retry line) missed it. Both versions now log one line per fallback, the failure type only: `[ask] fallback error: HTTP 429 (gemini-3.5-flash)`, `timeout`, `tool limit` (the r9 case), `unreadable answer`, or the error's class name. `eval:ask --direct` stops at the first HTTP 429 line (exit 2). Run 1 is kept as `eval/raw/stage2-run1-gemini-slow.json` ("Gemini slow: 29 fallbacks") and is not used for the comparison ranges.

## Tests (no Gemini calls)

`npm test` in this folder runs 21 tests that make no network calls, because `fetch` throws for the whole file. Each test plays the same scripted model replies to `runAskAgent`, through the real `createAskModel`, and to the graph. It then checks that both return the same `AskResult`, make the same sequence of model calls (model and tool mode), and write the same `[ask] fallback` log line (one per fallback, none otherwise). They cover:
- a plain answer;
- the nudge, and that it happens only once;
- no nudge for a "when will I…" question;
- switching to the backup after a timeout, a 503 or a 429;
- no backup on a 400;
- the backup failing too, including out of quota (429);
- an unreadable answer;
- the 15 s deadline;
- the r9 bug;
- the tool cap;
- the centre scope;
- both classify rules;
- `get_my_application`;
- that the nudge text matches the live text word for word.

I broke the backup's tools-off rule on purpose: 3 tests failed. With the nudge removed, 2 failed. With the live "tool limit" error removed, the r9 test failed. So the tests do catch differences.

## How to compare (after the quota reset)

```sh
npm install                       # once, in experiments/langgraph-agent
npm test                          # parity tests, no Gemini
# from the repo root:
npm run eval:ask -- --direct=both --set=all --runs=3 --pace=12 --out=eval/raw/compare.json
# or one run per command, with the same order alternation as --runs=3:
npm run eval:ask -- --direct=both --set=all --first-run=2 --pace=12 --out=eval/raw/stage2-run2.json
```

`--direct` calls both agents in-process, with the route's own inputs (`scripts/askDirect.ts`) and no answer cache. Each question goes to both versions, alternating which goes first. `--set=all` asks the 15 demo questions and the 22 from `eval/questions.json`; the 22 are graded exactly like `npm run eval` (`scripts/askGrading.ts`).

The demo set is the only one with signed-in parent (Priya) questions and the provincial and centre-scope cases. The main set is the graded one, with source document and page checks. Neither contains the other, which is why the comparison uses both.

## Files

- `src/state.ts`: the state that passes between nodes, and the run config, which the model can't change.
- `src/nodes.ts`: the five nodes.
- `src/graph.ts`: the edges.
- `src/runner.ts`: the live settings.
- `src/live.ts`: re-exports of the live code.
- `test/parity.test.ts`: the parity tests.
- `run-one.ts`: runs one question and prints each node as it runs.
- `spike-thinking.ts`, `spike-backup.ts`: the 2026-12-07 checks of `thinkingLevel` and thought signatures.

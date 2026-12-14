# LangGraph Ask CareQ (experiment)

> **In the app:** Ask CareQ runs the hand-built loop (`ASK_AGENT=custom`, the default). The LangGraph version lives in [`server/askGraph/`](../../server/askGraph/) and can be selected with `ASK_AGENT=langgraph`; its parity tests run with `npm test`. Both gave the same accuracy in the comparison below, and LangGraph timed out more often in our tests on Render's free tier. Prepare with AI runs on LangGraph (`PREPARE_FLOW=langgraph`, `server/prepareGraph/`).

Ask CareQ's agent loop, rebuilt in [LangGraph.js](https://langchain-ai.github.io/langgraphjs/) and compared with the hand-built loop the app uses. Both versions reuse the same CareQ code for everything that matters: the document search, the queue and prediction rule checks, the quote check that drops any sentence whose quote isn't word for word in the handbook, and the no-AI fallback. Only the loop around them differs.

The live app runs the hand-built loop (`runAskAgent` in `server/askAgent.ts`); this version ships with the app and is selected with `ASK_AGENT=langgraph`. LangSmith tracing is disabled; no data is sent outside the app other than the Gemini requests both versions make.

## The graph

```mermaid
flowchart LR
  S([start]) --> C[classify<br/>rule checks]
  C -->|answered by a rule| E([end])
  C --> A[agent<br/>Gemini]
  A -->|tool calls| T[tools<br/>document search]
  T --> A
  A --> K[check<br/>quote check]
  K -->|no information: search once more| A
  K --> E
  A -->|timeout or error| F[fallback<br/>no-AI answer]
  T -->|error| F
  K -->|no usable answer| F
  F --> E
```

## How it was compared

Same functions, same 37 questions (15 demo checks and the 22 graded questions in `eval/questions.json`), same model (gemini-3.5-flash-lite, temperature 0) and the same time limits. Each question went to both versions back to back, alternating which went first. Before that, 21 parity tests played the same scripted Gemini replies to both versions and required identical answers.

## Results

| | Hand-built | LangGraph |
| --- | --- | --- |
| Demo checks | 15/15 | 15/15 |
| Answers (12) | 11/12 | 11/12 |
| Refusals (10) | 9/10 | 9/10 |
| Quotes word for word | 100% | 100% |
| Lines of code in the loop | 126 | 257 |

Single run. Some answers in both versions used CareQ's no-AI fallback because the Gemini API was slow at the time; both versions were affected similarly (13 of 37 questions for the hand-built loop, 16 for LangGraph).

Lines of code count only the loop (no blanks or comments), not the CareQ functions both versions share. LangGraph also adds 4 dependencies (24 packages installed).

## What I learned

LangGraph makes the steps and the routing between them explicit: each step is a named node, each decision is an edge, and the whole flow can be drawn as above. For an agent this small (at most two searches and one retry), the hand-built loop is shorter and simpler to follow, so the app keeps it.

## Running it

This folder no longer has its own `package.json`: the code and the parity tests live in `server/askGraph/` and run from the repo root.

- `npm test` runs the parity tests (`server/askGraph/parity.test.ts`: scripted replies, no Gemini calls) with the rest of the app's tests.
- `node --import tsx scripts/ask-graph-one.ts "<question>" --centre=<id>` shows one question going through the graph node by node.

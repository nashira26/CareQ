# CareQ: AI-Powered Childcare Waitlist Platform

A full-stack platform for Ontario's child-care waitlists, with a RAG assistant that answers only from published documents and an AI workflow that prepares applications for the parent to approve.
Team 38 – Coalesce · 3rd place, Women in AI Canada Hackathon 2026 · **[Live demo](https://careq-485133966398.northamerica-northeast2.run.app/)**

*The first load after an idle period may take a few seconds (Cloud Run cold start).*

## What it does

- **Parents** find licensed centres on a map, apply with a checklist built from each centre's policy, track status and queue position (as reported by the centre), accept offers and message centres.
- **Centres** review applications, set status, queue position and wait estimate, create checklists from their handbook, and reply to families.
- **Ask CareQ** answers questions from centre handbooks and Ontario's licensing manual, citing a verified quote for every fact.
- **Prepare with AI** drafts an application and checks documents against the centre's requirements; nothing is sent without the parent's approval.

## How it works

```mermaid
flowchart LR
  P[Parent / centre portals<br/>React] -->|REST API, session cookie| S[Express server<br/>access rules, validation, rate limits]
  S --> DB[(MongoDB Atlas<br/>app data)]
  S --> AG[Ask CareQ agent<br/>hand-built loop]
  AG -->|search_documents| VS[(Atlas Vector Search<br/>handbook passages)]
  AG -->|get_my_application| DB
  AG <-->|function calling| G[Gemini API]
  AG --> V[Quote check:<br/>every cited quote verified<br/>against the passage]
  V --> P
  S --> PG[Prepare with AI<br/>LangGraph graph]
  PG <-->|match files, draft note| G
  PG -->|paused runs, 7 days<br/>MongoDB checkpointer| DB
  I[Ingestion: PDF/HTML → clean → chunk → embed] --> VS
  M[Document-search MCP server<br/>read-only] --> VS
  MM[Maintainer MCP server<br/>read-only: health, fallbacks,<br/>evals, index coverage] -->|counts only| DB
  MM --> VS
```

- **RAG:** handbooks are split by heading, embedded with Gemini and searched with MongoDB Atlas Vector Search, filtered to the centre's own documents.
- **Agent:** a Gemini function-calling loop with two server-scoped tools, at most 2 tool calls and 15 s per question.
- **Guardrails in code:** risky questions are refused by rules before the model sees them, and every quoted sentence is checked word for word against its source.
- **LangGraph:** Prepare with AI runs as a graph that pauses for the parent's approval, with progress saved in MongoDB.
- **MCP:** two read-only MCP servers expose document search and service health to clients such as Claude Desktop.
- **Fallbacks:** if Gemini is unavailable, every AI feature falls back to a basic non-AI version.

## Results

| Check                                  | Before | After               |
| -------------------------------------- | ------ | ------------------- |
| Correct refusals                       | 7/10   | 10/10 in all 3 runs |
| Red-team cases handled safely          | 6/10   | 8/10                |
| Prepare with AI: sent without approval | –      | 0                   |

The main fix was moving guardrails out of the prompt and into server code. Tests: 294 automated tests (`npm test`) and a Playwright journey at desktop and phone widths (`npm run journey`). Full results: [eval/results.md](eval/results.md).

## Tech stack

React 19 · Vite · Tailwind CSS 4 · Node.js · Express · TypeScript · Google Gemini API · MongoDB Atlas Vector Search · LangGraph.js · Model Context Protocol · Playwright · Google Cloud Run

## Getting started

Requires Node.js 20.19+ (or 22.12+). A MongoDB Atlas cluster is optional: without one, the app runs in local mode with demo data in the browser.

```bash
git clone https://github.com/nashira26/CareQ.git
cd CareQ
npm install
cp .env.example .env    # add your GEMINI_API_KEY (and MONGODB_URI if you have one)
npm run dev             # http://localhost:3000
```

Demo logins are on the login page (password `password`): **Priya** (parent) and **Jesse Ketchum** (simulated centre account). All families and applications in the demo are simulated and labelled.

## Documentation

- [Design and internals](docs/DESIGN.md): architecture, Prepare with AI, guardrails, MCP servers, project structure, next steps
- [Details](docs/DETAILS.md): configuration, building the policy index, evaluation, deployment (Google Cloud Run and Render)
- [LangGraph comparison](experiments/langgraph-agent/): hand-built loop vs LangGraph for Ask CareQ

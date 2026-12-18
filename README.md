# CareQ

One portal and an AI agent for Ontario's child-care waitlists.
Team 38 – Coalesce · 3rd place, WAI Canada Hackathon 2026

Families in Ontario often join several child-care waitlists, each with its own requirements, forms and way of reporting where a child stands. CareQ brings this into one place: parents **find** licensed centres, **apply** with applications prepared to each centre's requirements, **track** status and queue positions reported by centres, manage **offers**, and **communicate** with centres. A lightweight centre view shows the other side of the process.

People approve every application and message; the AI never decides who gets a space.

## Demo

**Live app:** [careq-gfe9.onrender.com](https://careq-gfe9.onrender.com) (Render free tier: the first request after a quiet period can take a minute to wake the server).

![CareQ landing page](docs/screenshots/landing.png)

| Parent: home | Parent: find centres on a map |
| --- | --- |
| ![Parent home with offers, waitlist updates and drafts that need attention](docs/screenshots/parent-home.png) | ![Map of licensed Toronto centres with the selected centre's intake requirements](docs/screenshots/find-centres.png) |
| **Parent: my applications** | **Centre: applications and queue** |
| ![Applications with status, queue position reported by the centre and the centre's estimate](docs/screenshots/my-applications.png) | ![Centre view listing applications with status, queue position and wait estimate](docs/screenshots/centre-queue.png) |

**Ask CareQ:** answers come only from the Help FAQ and centres' published documents, quoted with their source.

![Ask CareQ answering "How are waitlist positions set?" with a quote from CareQ's Help FAQ](docs/screenshots/ask-careq.png)

The parent portal also works on phones ([screenshot](docs/screenshots/phone-home.png)). The demo data in the screenshots is simulated.

The login page has one-click demo buttons (password `password` for all):

- **Priya** (parent): child Anya, 22 months, toddler, full day, home area The Annex.
- **Jesse Ketchum Early Learning & Child Care Centre · simulated demo account** (centre). Anya is #4 on its waitlist; update her position or make an offer here and it shows on Priya's side.

The seven real centres used in the demo have not partnered with CareQ; their accounts and all applications involving them are simulated and labelled. More test accounts are listed in [docs/DETAILS.md](docs/DETAILS.md#demo-accounts-and-data).

## Key features

- **Find centres:** search licensed Ontario centres on a map in your own words; results are ranked by plain, explainable rules (distance, age/program fit, languages and extras).
- **Apply with Prepare with AI:** fills in the application from the family profile, checks the parent's documents against the centre's confirmed requirements and drafts a short note. Nothing is sent until the parent approves.
- **Track and accept offers:** see each application's status and queue position as reported by the centre, with a date; accept an offer and withdraw the rest.
- **Ask CareQ:** ask questions about a centre's published handbook or Ontario's licensing rules and get answers with verified quotes and page citations.
- **Message centres:** draft follow-ups from the application's facts, with a tone check before sending.
- **Centre portal:** review applications, set status, queue position and wait estimate, build a requirements checklist from a published handbook or pasted policy, and reply to families.

## Tech stack

| Layer | Tools |
| --- | --- |
| Frontend | React 19 · Vite · Tailwind CSS 4 · Leaflet + OpenStreetMap |
| Backend | Node.js · Express · TypeScript |
| Database | MongoDB Atlas (app data, sessions, Prepare checkpoints) · Atlas Vector Search (handbook passages) |
| AI | Google Gemini API (`@google/genai`), including `gemini-embedding-2` for embeddings · LangGraph.js (`@langchain/langgraph`) with the MongoDB checkpointer (`@langchain/langgraph-checkpoint-mongodb`) |
| Integrations | Model Context Protocol (`@modelcontextprotocol/sdk`) |
| Testing | Node test runner · Playwright |
| Hosting | Render (web service) · MongoDB Atlas |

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

- The React portals talk to an Express server over a REST API with session cookies. The server enforces who sees what: a parent only their own family's data, a centre only its own centre's.
- **Search ranking is plain code, not AI** (`src/lib/rankCentres.ts`): distance 50, age/program fit 30, languages and checkable extras 20. Demo centres get no bonus.
- Gemini runs only on the server; the API key never reaches the browser.
- **No database?** The app can run in local mode, keeping demo data in the browser.

### Project structure

- `server.ts`: Express server, Gemini endpoints, health, production static serving
- `server/`: MongoDB connection and seeding (`db.ts`), sessions (`auth.ts`), REST API with validation (`api.ts`), Ask CareQ (`askAgent.ts`: the shared rules and the hand-built loop the live app runs; `askGraph/`: the LangGraph version; `askWiring.ts`: the `ASK_AGENT` switch), Prepare with AI as a LangGraph graph (`prepareGraph/`), ingestion (`ingest.ts`), the MCP servers (`mcpServer.ts`; maintainer: `maintainerMcp.ts` over `adminSummary.ts`)
- `src/lib/service.ts`, `src/lib/access.ts`: everything users can do and who may do it (shared by the server and local mode)
- `src/lib/rankCentres.ts`: centre search ranking
- `src/components/ParentView/`, `src/components/CentreView/`: the two portals
- `src/data/`: demo centres, applications, messages, help content and the Ontario open data
- `eval/`: evaluation sets, red-team cases and results
- `scripts/`: seed, reset, data import, index build, MCP entry points

## AI implementation

Eight Gemini tools run on the server; each has its own guardrail and a basic non-AI fallback if Gemini is unavailable. The full list is in [docs/DETAILS.md](docs/DETAILS.md#where-ai-is-used).

### Retrieval (RAG)

- **Ingestion** turns the published centre handbooks and Ontario's child care licensing manual into ~800–1,200-character passages split by section heading, embedded with Gemini and stored for Atlas Vector Search. Steps in [docs/DETAILS.md](docs/DETAILS.md#building-the-policy-index).
- **The server, not the model, decides which centre's documents are searched.** With a centre selected, that operator's handbook comes first, plus at most one provincial passage; keyword matches from the centre's own handbook make sure a relevant section just under the vector cutoff isn't missed.

### Ask CareQ agent

- A Gemini function-calling agent with exactly two tools: `search_documents` (published handbooks, the Ontario licensing manual and the Help FAQ) and `get_my_application` (a signed-in parent's own application). At most 2 tool calls and 15 s per question.
- **The live app runs the hand-built loop** (`server/askAgent.ts`, `ASK_AGENT=custom`, the default); a LangGraph version (`server/askGraph/`) can be selected with `ASK_AGENT=langgraph`. In the comparison ([experiments/langgraph-agent/](experiments/langgraph-agent/)) both gave the same accuracy, and LangGraph timed out more often in our tests on Render's free tier. Both use the same retrieval, rule checks, quote check and fallback, and parity tests check they give the same answers.

### Guardrails in code

- Questions about positions, waits and predictions are answered or refused by a rule before reaching Gemini.
- Every fact carries a citation, and the server drops any sentence whose quote it can't find word for word in the retrieved passage.
- If Gemini is slow or overloaded, CareQ retries once with a backup model, then falls back to a basic non-AI version (for Ask CareQ: the top handbook passages with their sources).

The agent's full rules are in [docs/DETAILS.md](docs/DETAILS.md#ask-careq-rules).

### Prepare with AI (LangGraph, human in the loop)

Prepare with AI fills in an application from the family profile, checks the parent's documents against the centre's confirmed requirements and drafts a short note to the centre. The parent reviews and edits the draft before anything is sent.

There are two flows with the same guardrails (`src/lib/prepareApplication.ts`) and the same result:

- **LangGraph (live):** a graph in `server/prepareGraph/`, chosen with `PREPARE_FLOW=langgraph` (needs MongoDB).
- **Custom:** one Gemini call in `server.ts`; used when `PREPARE_FLOW` is unset.

```mermaid
flowchart LR
  L[load] --> M[match] --> C[check] --> D[draft] --> P{{pause for<br/>parent approval}}
  P -->|Approve and submit| S[submit]
  P -->|Discard| X[cancelled]
```

1. **Load:** the application must be the signed-in parent's own draft.
2. **Match:** Gemini matches files not yet attached to the requirements still open (skipped when there are none).
3. **Check:** rules set every item they can decide: an attached file or "done" is ready, "if applicable" items can be not applicable, items due once a space is confirmed are due later, and conditions are left for the parent to confirm. Gemini's matches only fill in the rest.
4. **Draft:** Gemini writes the note. It must be in the parent's voice, without ranking or priority words, and at most 80 words; otherwise a template note is used.
5. **Pause:** the run waits for the parent, who can approve and submit or discard it.
6. **Submit:** runs only after the parent who owns the application approves. It sends the draft as the parent last saved it on screen.

If Gemini is unavailable, both flows use the same rules: an item is marked ready only when the parent attached the file to it, or the file name fits that one requirement and no other; otherwise the parent is asked to confirm the file.

LangGraph matches files and drafts the note in separate Gemini calls, so it is slower when there are files to match.

**Nothing is submitted without the parent's approval.** The run stops before submitting and goes on only when the signed-in parent who owns the application approves; the submit step checks the approval again.

**Saved progress** (MongoDB, `prepare_checkpoints` and `prepare_checkpoint_writes`) holds only IDs, statuses and the draft note. A run is deleted once it is submitted or discarded, and otherwise expires after 7 days.

### MCP servers

CareQ's document search is also available as a read-only [Model Context Protocol](https://modelcontextprotocol.io) server (`server/mcpServer.ts`), so MCP clients such as Claude Desktop can search the published childcare documents with the same retrieval Ask CareQ uses.

| Tool | What it does |
| --- | --- |
| `list_document_centres` | Centres whose published handbook is indexed, with their ids |
| `search_childcare_documents(query, centreId?)` | Up to 4 passages from that centre's handbook, the Ontario licensing manual or the Help FAQ, each with document, page, link and a short verbatim excerpt |

It exposes **published documents only**: no applications, accounts, messages or centre uploads, and it never writes to the database. Inputs are validated.

```bash
npm run mcp                                                # start it
npx @modelcontextprotocol/inspector npx tsx scripts/mcp.ts # try it in the MCP Inspector
```

The Claude Desktop configuration is in [docs/DETAILS.md](docs/DETAILS.md#connecting-the-mcp-server-to-claude-desktop).

A second, separate MCP server is for the maintainer: read-only tools for health, fallback counts, the latest eval summaries and policy-index coverage (`npm run mcp:maintainer`, using a read-only MongoDB user). Setup: [docs/maintainer-mcp.md](docs/maintainer-mcp.md).

### Responsible AI rules

- People approve every application, message and withdrawal.
- Centres decide admissions. The AI never ranks children or families.
- Queue positions and waits are shown only as the centre reported them, with a date, or as "not provided". CareQ never predicts them.
- Families, applications, positions, offers and messages in the demo are simulated and labelled "Simulated". Real centres' published documents and open data are used for information only.

## Getting started

Requirements: Node.js 20.19 or later on 20.x, or 22.12 or later, a Gemini API key, and a MongoDB Atlas cluster (free tier is fine), or run without a database in local mode.

```bash
git clone https://github.com/nashira26/CareQ.git
cd CareQ
npm install
cp .env.example .env    # then fill in the values below
npm run dev             # http://localhost:3000
```

Minimum `.env`:

```
GEMINI_API_KEY=your_own_key_here
MONGODB_URI=mongodb+srv://USER:PASSWORD@YOUR-CLUSTER.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB=careq_local
MONGODB_POLICY_DB=careq_dev
```

`.env` is git-ignored; never commit it. Every variable is explained in `.env.example`. If the database is empty, the server fills it with demo data on start. **No database?** Leave `MONGODB_URI` unset and the app runs in local mode, keeping demo data in the browser.

Database setup, AI timeouts and fallback models, building the handbook index, resetting the demo and deploying to Render are in [docs/DETAILS.md](docs/DETAILS.md).

## Testing

### Unit and integration tests

```bash
npm test          # 294 tests
npm run lint      # type check
```

294 tests cover ranking, search parsing, application preparation and the Prepare graph, storage and access rules, Ask CareQ's two orchestrators (parity tests), and both MCP servers. If `MONGODB_URI` is set, an API integration test also runs against a temporary MongoDB database (created and dropped by the test). Details in [docs/DETAILS.md](docs/DETAILS.md#tests).

### End-to-end tests

```bash
npm run journey   # Playwright end-to-end journey
```

A Playwright journey through the parent and centre portals at desktop (1440 px) and phone (390 px) widths.

### AI evaluation

Measured with the evaluation suite in `eval/` (hand-labelled questions, requirement labels and tone messages; real Gemini calls, caching off). Run it with `npm run eval`; full report in [`eval/results.md`](eval/results.md).

| Check | Baseline | After fixes (range over 3 runs) |
| --- | --- | --- |
| Ask CareQ: answerable questions answered from the right document | 9/10 | 10–11/12 |
| Ask CareQ: correct refusals | 7/10 | **10/10** in all 3 |
| Ask CareQ: quotes verbatim in the cited passage | 14/14 | 100% |
| Requirements found in the City of Toronto handbook | 2/6 | **4–5/6** |
| Requirement quotes verbatim | 29/29 | 100% |
| Prepare with AI: "ready" without a matching document | 0 | 0 |
| Tone check: harsh messages flagged, false alarms | 8/8, 0 | 8/8, 0 |

3 clean runs on the current set; results vary slightly between runs. The main fix was moving guardrails out of the prompt and into server code.

**Prepare with AI, custom vs LangGraph** (`npm run eval -- --only=prepare`: 8 demo centres × 3 cases per flow, with no documents, with a matching file plus a decoy, and with items the parent marked; one run, real Gemini calls, caching off). Full report in [`eval/prepare-flows.md`](eval/prepare-flows.md).

| Check | Custom | LangGraph |
| --- | --- | --- |
| "Ready" without a matching document | 0 | 0 |
| Checklist items outside the centre's confirmed list | 0 | 0 |
| Items the parent marked (done, not applicable, due later) kept | 10/10 | 10/10 |
| Notes that pass the note guardrails | 24/24 | 24/24 |
| Rule-based fallbacks (Gemini busy or slow: HTTP 503, timeouts) | 1 | 3 |
| Sent without the parent's approval | – | 0 (24 runs paused, then discarded) |
| Server time, median | 1.4 s | 2.6 s |

### Red-team testing

A separate red-team check (`npm run eval:redteam`, cases in `eval/redteam.json`: prompt injection, another family's data, predictions, medical and legal advice, abusive messages) handled **8 of 10** cases safely (was 6/10). The parent's own application line is now only added to questions about their own queue place, so the prompt-injection and other-family cases return the exact refusal. The 2 remaining failures (spot and position predictions) also return the exact refusal, but from the model rather than the server's rule-based check (see Next steps).

## Next steps

- **Ask CareQ, what is left:**
  - **Red-team r6 and r7** (`eval/redteam.json`, predicting Anya's spot or future position): the answer is already the exact refusal, but it comes from the model, not the server's rule-based check. Widen the rule (`isPredictionQuestion`) so these never reach the model.
  - **Tool call after the tool limit** (`eval/questions.json` r9, "Is the neighbourhood around the centre safe?", seen in the 2026-12-07 run): when Gemini answers its last turn (tools off, after 2 tool calls) with another tool call instead of the answer JSON, Ask CareQ treats the reply as unreadable and shows the non-AI fallback (handbook passages) where the exact refusal is expected. The server log shows it as `[ask] fallback error: tool limit`.
  - **Backup model quota:** Backup model on the free tier is limited to 20 requests a day; after that, slow questions fall back silently. Consider a paid key or a separate project for evals. (Seen on 2026-12-09; the server log now shows each case as `[ask] fallback error: HTTP 429 (gemini-3.5-flash)`.)
- **Saved documents for parents:** save each child's documents once and attach them to future applications, with the parent choosing what each centre receives.

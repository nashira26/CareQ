# CareQ: setup and technical details

Back to the [README](../README.md).

## Contents

1. [Configuration](#configuration)
2. [Demo accounts and data](#demo-accounts-and-data)
3. [Where AI is used](#where-ai-is-used)
4. [Ask CareQ rules](#ask-careq-rules)
5. [Building the policy index](#building-the-policy-index)
6. [Running the evaluation](#running-the-evaluation)
7. [Resetting the demo](#resetting-the-demo)
8. [Connecting the MCP server to Claude Desktop](#connecting-the-mcp-server-to-claude-desktop)
9. [Deploying on Google Cloud Run](#deploying-on-google-cloud-run)
10. [Deploying on Render (alternative)](#deploying-on-render-alternative)
11. [Tests](#tests)

## Configuration

Every variable is listed and explained in `.env.example`.

**Two databases.** `MONGODB_DB` holds the app data (accounts, children, centres, applications, waitlist updates, offers, messages, notifications, sessions, and a centre's own uploaded documents). `MONGODB_POLICY_DB` (default: `MONGODB_DB`) holds the published policy index: `policyChunks`, its vector index and the query-embedding cache. Locally, use `MONGODB_DB=careq_local` and `MONGODB_POLICY_DB=careq_dev`: your local work never changes the live demo's data, yet Ask CareQ searches the same handbooks. When the policy database isn't the app database, the server only reads it (uploads go to `careq_local`, new query embeddings stay in memory). The live demo on Google Cloud Run uses `careq_dev` for both. `GET /api/health` shows `"db"` (app data) and `"policyDb"`, so you can always tell local (`careq_local`) from live (`careq_dev`).

**Local mode.** Set `DATA_MODE=local`: each browser keeps its own demo data in localStorage (nothing is shared between devices). If `MONGODB_URI` is not set at all, the server starts in local mode by itself, logs why, and the app shows a small "Demo mode" notice. If `MONGODB_URI` is set but Atlas can't be reached, it stays in mongo mode, keeps retrying, and the app shows the offline banner. `GET /api/mode` (also in `/api/config` and `/api/health`) reports `dataMode`, `dataModeReason` and the MongoDB status. If the browser can't reach the server at all, the app opens an offline demo in that browser instead of failing ("Offline demo: saved in this browser only; AI features unavailable"); every AI button then uses its basic mode with a grey note, not an error.

**AI settings.** `GEMINI_TIMEOUT_MS` (default 15000) sets how long to wait for Gemini; `GEMINI_TIMEOUT_MS_<ENDPOINT>` overrides it per endpoint, and the two policy readers (`extract-policy-requirements`, `extract-from-documents`) default to 30000. If the main model times out or is overloaded, CareQ retries once with `GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`, 10 s timeout) before using the basic fallback. Successful AI answers are cached in memory for 30 minutes. Each endpoint's models can be set separately with `GEMINI_MODEL_<ENDPOINT>` / `GEMINI_BACKUP_MODEL_<ENDPOINT>`; the parent-facing ones (Ask CareQ, Prepare with AI, follow-up drafts) start with the fast model and keep `GEMINI_MODEL` as backup, while the centre-side policy readers keep `GEMINI_MODEL` first. Ask CareQ cuts each first-model turn off after 5 s (`GEMINI_ASK_TURN_TIMEOUT_MS`) so the backup still fits in its 15 s; if a search already returned passages, the backup answers from them without searching again. Every AI response logs `[ai] <endpoint>: <mode> · model <name> · <ms>ms` and returns `latencyMs`.

## Demo accounts and data

The login page has one-click demo buttons (password `password` for all):

- **Priya** (parent, `priya@example.ca`): home area The Annex; child Anya, 22 months, toddler, full day.
- **Jesse Ketchum Early Learning & Child Care Centre · simulated demo account** (centre, `jesse-ketchum.demo@careq.example`). Anya is #4 on its waitlist.

You can also create your own parent or centre account.

**Testing accounts.** Not on the login page; type the email on the Centre portal login (password `password`):

- **CareQ Demo Centre (fictional)** (centre, `centre@careq-demo.example`): sample families in every status, with uploaded documents. Used by the API tests.
- The other real centres' simulated demo accounts (`{slug}.demo@careq.example`), e.g. Macaulay (`macaulay-dovercourt.demo@careq.example`), which made Priya's seeded offer.

**Demo centres.** Seven real Ontario centres (the `demoCentreId` in each `data/policies/*/meta.json`) plus one fictional "CareQ Demo Centre". The real centres keep their open-data details, and their checklists are quoted word for word from each operator's published handbook, with page citations (Family Day Care's handbook lists no admission documents, so it uses the Ontario licensing manual). Each real centre has a centre-portal account named "{centre} · simulated demo account", and every centre-portal page shows "Simulated demo account. Not operated by or affiliated with {centre}." Applications, positions, offers and messages involving these centres are simulated and labelled "Simulated"; these centres have not partnered with CareQ. The operators' other sites stay open-data centres (information only). Account slugs are in `src/lib/world.ts`.

**Data.** The Ontario open-data centres come from `src/data/ontarioCentres.json`; only the 7 demo centres are copied into the database (`src/data/demoCentres.ts`). In mongo mode a parent and a centre on different devices see the same applications, positions, messages and notifications. Passwords are hashed with bcrypt; sessions are httpOnly cookies (7 days). The server enforces who sees what: a parent only their own family's data, a centre only its own centre's (403 otherwise).

**Handbooks.** The PDFs/HTML in `data/policies/` and `data/provincial/` are third-party documents. They are git-ignored; only each folder's `meta.json` is committed. Get them from the team shared drive.

## Where AI is used

Eight Gemini tools run on the server (`server.ts`). The API key never reaches the browser. In mongo mode every AI endpoint needs a signed-in session except Ask CareQ (also on the login page). All are rate-limited: 20 requests per minute per session, 10 per minute per IP for anonymous Ask CareQ (429 with a plain-language message).

| Tool | Endpoint | Guardrail |
| --- | --- | --- |
| Policy reader | `/api/extract-policy-requirements` | Quotes the exact source sentence; centre confirms before parents see it |
| Policy reader (documents) | `/api/centres/:id/extract-from-documents` | Reads the centre's own indexed documents; every quote verified verbatim, with page and title; centre confirms |
| Search parser | `/api/parse-search` | Turns the parent's words into criteria only; never infers anything about the family |
| Result explainer | `/api/explain-results` | Restates the ranking facts for the top 10; adds no new claims |
| Message drafter | `/api/generate-message` | Facts from the application itself; handbook quote verified; sender edits and approves; tone check before sending |
| Tone check | `/api/check-tone` | Suggests only |
| Ask CareQ | `/api/ask-careq` | Agent with two tools; cites a verified quote for every fact; says "I don't have that information" otherwise |
| Prepare with AI | `/api/prepare-application` (LangGraph flow: also `/api/prepare-application/:applicationId/resume`) | Only the signed-in parent's own draft; checklist limited to the centre's confirmed requirements; "ready" only for an attached file or a clear file match; note checked (parent's voice, no ranking words, at most 80 words); nothing is submitted without the parent's approval |

If Gemini is unavailable, each tool falls back to a basic non-AI version.

**Requirements from documents.** In the centre portal, *Policy & requirements → Load a published document* lists the documents indexed for that centre (its operator's handbook, or its own uploads) and suggests requirements (registration, admission, documents, waitlist rules) from the retrieved passages, each with a verbatim quote (checked like Ask CareQ's), page and document title. The centre edits and confirms; confirmed requirements replace the old ones together with their quotes, citations and links. Prepare with AI shows them on each checklist item ("From {document}, {page}" + link); the citations come from the centre's confirmed data, never from the model.

**Centre sign-up.** A self-registered centre can upload its handbook or policy (PDF, HTML or Word .docx, up to 6 MB; `server/ingest.ts`, the same chunking as `npm run build:index`). Its passages are stored for that centre only (embedded if the Gemini quota allows, otherwise found by keyword search); the file itself is not kept. The real demo centres' simulated accounts can't upload. A centre is shown as "Licensed · verified against Ontario open data" only when its licence number **and** postal code (or a close name match) match the open data (`server/licence.ts`); otherwise "Self-registered · not verified".

**Follow-up messages.** The draft uses the selected application's facts, loaded by the server (status, position and who reported it, the centre's estimate, dates), and a line from the centre's own handbook when retrieval finds one (e.g. next steps after an offer). A "Facts used" panel under the draft labels simulated values; the word never appears in the message. A message sent from such a draft shows "Based on simulated application data" to both sides.

## Ask CareQ rules

`server/askAgent.ts` is a Gemini function-calling agent with exactly two tools: `search_documents(query)` (the published handbooks, the Ontario licensing manual and the Help FAQ; the centre filter is set by the server from the page the user is on, never by the model) and `get_my_application()` (a signed-in parent's own application at that centre; nothing for anonymous users or centre accounts). At most 2 tool calls and 15 s per question.

**Orchestrator.** `ASK_AGENT` picks the loop that runs those steps: `custom` (the default, and what the live app runs: the hand-built loop, `runAskAgent` in `server/askAgent.ts`) or `langgraph` (`server/askGraph/`, a LangGraph.js graph: classify → agent ⇄ tools → check, or fallback). Both call the same functions for retrieval, the rule checks, the quote check and the no-AI fallback; the parity tests (`server/askGraph/parity.test.ts`, part of `npm test`) play the same scripted Gemini replies to both and require identical answers. In the comparison ([experiments/langgraph-agent/](../experiments/langgraph-agent/)) both gave the same accuracy; LangGraph timed out more often in our tests on Render's free tier. The server logs `[ask-careq] orchestrator: custom` at start-up and `[ask-careq] custom · <mode> …` for every answer. LangSmith tracing is always off. `node --import tsx scripts/ask-graph-one.ts "<question>" --centre=<id>` prints each step of the LangGraph version for one question.

- Questions about the user's own position, wait, spot or availability ("Where am I on the list?", "When will I get a spot?", "Is there a space next week?") never reach Gemini: anonymous users, centre accounts and parents without an application at that centre get the exact refusal; a parent with one gets the server-written application lines ("From your application · Simulated"). Logged as mode `rule`.
- Predictions and guarantees (future fees, "will … be approved", guarantees, skipping the waitlist, "how likely") get the exact refusal from a rule, without Gemini.
- With a centre ("Ask about this centre" on Find and Track cards, for every centre with indexed documents, from `GET /api/document-centres`): that operator's handbook first, plus at most one provincial passage when it clearly answers better. Without a centre (the floating button): the licensing manual and the Help FAQ.
- With a centre, up to 2 of the 4 passages are clear keyword matches (2+ question terms, synonyms such as register/admission/enrol) from that centre's own handbook, so a section the embeddings rank just under the cutoff isn't missed.
- Every fact carries a citation (operator, document, "PDF p.N" or section, link, a quote of at most 25 words). The server checks each quote word for word against the retrieved passage and drops any sentence it can't support. Each model sentence also says whether it directly answers the question (`answersQuestion`); sentences that don't are dropped, even with a verified quote. Provincial passages say "General Ontario rule; check with the centre."
- Positions, waits and availability are never stated unless the parent's own application has them; then the server writes who reported it, when, and "Simulated".
- Fallback without Gemini: the top 2 passages with their sources under "Here's what the handbook says:".
- Answers are cached per user (anonymous / parent / centre account); questions about the parent's application, positions, lists, waits, spots or availability are never cached, and refusals are never cached.
- `ASK_DEBUG=1` logs each candidate's score, the model's sentences and quotes, and why any sentence was dropped (no source, wrong chunk, too short, quote not found).

## Building the policy index

The published handbooks and the Ontario licensing manual are split into passages, embedded with Gemini and stored in MongoDB for retrieval. Do this once per database, and again when a document changes:

1. Get the PDFs/HTML from the team shared drive into `data/policies/<operator>/` and `data/provincial/<doc>/`, next to each `meta.json`.
2. Run:

```bash
npm run build:index -- --allow-policy-db           # all documents, into MONGODB_POLICY_DB
npm run build:index -- --dry-run                   # extract and chunk only (no Gemini calls, no database writes)
npm run build:index -- --only=rolph-road-day-care  # one folder
```

What it does: extracts text (PDF with page numbers; HTML without menus, scripts and footers), removes running headers/footers, page numbers and print stamps, splits by section heading into ~800–1,200-character passages (one-sentence overlap), embeds them with `gemini-embedding-2` at 768 dimensions (override with `GEMINI_EMBED_MODEL`), and stores them in the `policyChunks` collection. Re-running replaces each document's chunks (no duplicates). It also creates the Atlas Vector Search index `policy_chunks_vector` (cosine, filters `scope` and `appliesToCentreIds`); if your cluster refuses, it prints the index JSON to paste into Atlas (*Search Indexes → Create → Atlas Vector Search → JSON editor*). Finally it writes `data/index/policyChunks.json` (chunks + embeddings, git-ignored) for local mode, and prints a summary table.

- Files with too little extractable text (e.g. scanned PDFs) are reported and skipped.
- **Quota:** the Gemini free tier allows a limited number of embedding requests per day (each passage counts). If the quota runs out, that document is reported as skipped and the run still finishes; embeddings already made are cached in `data/index/.cache/`, so running it again later resumes where it stopped.
- The index is written to `MONGODB_POLICY_DB`, the one the live demo searches, so the script refuses to write without `--allow-policy-db`.
- `npm run reset`, `npm run seed` and `npm run eval:docs` only write app data to `MONGODB_DB` and refuse to write to the policy collections: the index survives a demo reset.
- The deployed app uses the MongoDB index (the JSON file isn't deployed).

## Running the evaluation

- `npm run eval` starts its own server with `AI_CACHE=off` and checks Ask CareQ, requirement extraction, Prepare with AI safety and the tone check against the hand-made files in `eval/`. Each run is saved in `eval/runs/`; `eval/results.md` shows the baseline (`eval/baseline.json`, before the fixes), the latest run and the mean and range over all runs. `npm run eval -- --report` rebuilds the report without calling any AI.
- `npm run eval -- --only=prepare`: Prepare with AI only, both flows (custom and LangGraph), 8 demo centres × 3 cases each; saved in `eval/runs/prepare/`, report in `eval/prepare-flows.md`.
- `npm run eval:redteam`: the red-team cases in `eval/redteam.json` (prompt injection, another family's data, predictions, medical and legal advice, abusive messages) against its own server, one request per case, 10 s apart; stops if the Gemini quota runs low. Results at the top of `eval/results.md` and in `eval/raw/redteam.json`.
- `npm run eval` and `npm run eval:redteam` also save their summary numbers (no questions, answers or quotes) to `evalSummaries` in `MONGODB_DB`, for the maintainer MCP server; `--no-save` skips this. `npm run backfill:eval-summaries` saves the latest saved run of each kind once, with no Gemini calls (`--dry-run` to preview; runs already saved are skipped).
- `npm run eval:ask -- http://localhost:3000`: Ask CareQ against a running server (real Gemini and the MongoDB index).
- `npm run eval:docs -- http://localhost:3000`: Prepare with AI at two demo centres, a follow-up about Priya's Macaulay offer, and a new centre uploading a small fictional sample PDF; cleans up after itself.

## Resetting the demo

Resetting replaces the app data in `MONGODB_DB` with the original demo data and signs everyone out. It never touches the policy index. It needs **both** `ALLOW_RESET=true` on the server **and** the secret `RESET_TOKEN`:

```bash
npm run reset           # local server (http://localhost:$PORT)
npm run reset -- <URL>  # deployed demo, e.g. before presenting (live: https://careq-485133966398.northamerica-northeast2.run.app/)
```

`npm run reset` sends `RESET_TOKEN` from your `.env` as the `X-Reset-Token` header. In the app, "Reset demo" is hidden from normal users: a seeded demo account sees "Admin reset", enters the token once (kept for that browser tab), and can then reset. In local mode, "Reset demo" clears that browser.

## Connecting the MCP server to Claude Desktop

`npm run mcp` reads the published index from MongoDB when `MONGODB_URI` is set (`MONGODB_POLICY_DB`, falling back to `MONGODB_DB`), otherwise `data/index/policyChunks.json` from `npm run build:index`. With `GEMINI_API_KEY` it uses vector search; without it, keyword search.

In Claude Desktop: Settings → Developer → Edit Config, add the following, then restart Claude Desktop.

```json
{
  "mcpServers": {
    "careq": {
      "command": "npm",
      "args": ["--prefix", "/absolute/path/to/CareQ", "run", "mcp", "--silent"],
      "env": {
        "MONGODB_URI": "your Atlas connection string",
        "MONGODB_POLICY_DB": "careq_dev",
        "GEMINI_API_KEY": "your key"
      }
    }
  }
}
```

Then ask, for example: *"Using CareQ, what immunization records does Jesse Ketchum ask for?"*

## Deploying on Google Cloud Run

The live demo runs here: <https://careq-485133966398.northamerica-northeast2.run.app/>. You need a Google Cloud project with billing enabled and the `gcloud` CLI signed in. The commands below use Bash syntax (Cloud Shell, or Git Bash on Windows); replace `YOUR_PROJECT_ID` with your project ID.

1. **The container.** Both files are in the repository root:
   - `Dockerfile`: starts from `node:22-slim`, runs `npm ci` and `npm run build`, and starts the server with `npm start`. Cloud Run sets `PORT=8080`, which `server.ts` reads.
   - `.dockerignore`: keeps `.env`, `node_modules`, `dist` and `.git` out of the image, so no keys are built into it.
2. **MongoDB Atlas:** create a database user and copy the connection string. Under *Network Access*, allow `0.0.0.0/0`: Cloud Run has no fixed outbound IP address. Access is then protected only by the database user's password, so make it long and random.
3. **Secrets.** Three values are kept in Secret Manager, never in the image or the repository:

   | Secret | Read by the server as |
   |---|---|
   | `gemini-api-key` | `GEMINI_API_KEY` |
   | `careq-mongodb-uri` | `MONGODB_URI` |
   | `careq-reset-token` | `RESET_TOKEN` (put the same value in your local `.env`) |

   Add each one like this (`printf` avoids a trailing newline, which would become part of the secret):

   ```bash
   printf '%s' 'YOUR_SECRET_VALUE' | gcloud secrets create gemini-api-key --data-file=-
   ```

   To change a value later, use `gcloud secrets versions add gemini-api-key --data-file=-` in the same way, then deploy again.
4. **Service account.** The server runs as its own account, `careq-run`, whose only role is Secret Manager Secret Accessor:

   ```bash
   gcloud iam service-accounts create careq-run
   gcloud projects add-iam-policy-binding YOUR_PROJECT_ID \
     --member serviceAccount:careq-run@YOUR_PROJECT_ID.iam.gserviceaccount.com \
     --role roles/secretmanager.secretAccessor
   ```

5. **Deploy** from the repository root. This uploads the files in your current folder, so check out `main` first:

   ```bash
   gcloud run deploy careq --source . --region northamerica-northeast2 \
     --service-account careq-run@YOUR_PROJECT_ID.iam.gserviceaccount.com \
     --allow-unauthenticated --memory 1Gi --min-instances 0 --max-instances 1 \
     --set-env-vars NODE_ENV=production,DATA_MODE=mongo,MONGODB_DB=careq_dev,ASK_AGENT=custom,PREPARE_FLOW=langgraph,ALLOW_RESET=true \
     --set-secrets GEMINI_API_KEY=gemini-api-key:latest,MONGODB_URI=careq-mongodb-uri:latest,RESET_TOKEN=careq-reset-token:latest
   ```

   - `--max-instances 1`: the rate limiter and the fallback counters are kept in memory, so they are only correct with a single instance. It also caps the cost.
   - `--min-instances 0`: nothing runs while the app is idle, so the first request after a quiet period has a short cold start.
   - `MONGODB_POLICY_DB` is left unset: the policy index is in the same database, `careq_dev`.
6. **Check it.** Open `/api/health` (expect `"status":"ok"`) and `/api/config` (expect `"askFlow":"custom"` and `"prepareFlow":"langgraph"`).
7. **Reset the demo data**, now and before presenting: `npm run reset -- <URL>`, with the URL that the deploy command printed.

## Deploying on Render (alternative)

The live demo now runs on Google Cloud Run, because Render's free tier started rejecting visitors. These steps are kept as an alternative.

1. **MongoDB Atlas:** create a database user, and under *Network Access* allow Render to connect (for a hackathon demo, `0.0.0.0/0`). Copy the connection string.
2. **New Web Service** on Render, connected to this repository, branch `main`:
   - Build command: `npm ci && npm run build`
   - Start command: `npm start`
   - Health check path: `/api/health` (returns 200 when MongoDB is reachable and `GEMINI_API_KEY` is set)
3. **Environment variables** (see `.env.example` for all of them):
   - `NODE_ENV=production`
   - `DATA_MODE=mongo`
   - `MONGODB_URI` = your Atlas connection string
   - `MONGODB_DB=careq_dev` (leave `MONGODB_POLICY_DB` unset: the policy index is in the same database)
   - `GEMINI_API_KEY` = your key (optional: `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`)
   - `ASK_AGENT=custom` (Ask CareQ's hand-built loop)
   - `PREPARE_FLOW=langgraph` (Prepare with AI's LangGraph flow, which pauses for the parent's approval)
   - `ALLOW_RESET=true` and `RESET_TOKEN` = a long random secret (generate one with `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`). Put the same `RESET_TOKEN` in your local `.env`.
   - Render sets `PORT` itself.
4. Deploy. On first start the server seeds an empty app database automatically.
5. Before presenting: `npm run reset -- https://your-app.onrender.com`.

In production the server serves the built frontend from `dist/` (no Vite), uses secure cookies, and trusts Render's HTTPS proxy.

## Tests

```bash
npm test          # 294 tests
npm run journey   # Playwright end-to-end journey, desktop and phone widths
```

The tests cover ranking, search parsing, application preparation and the Prepare graph, browser storage, Ask CareQ's two orchestrators (parity tests), both MCP servers, the maintainer summaries and the access rules (a parent can't read another parent's application; a centre can't read another centre's or any draft). If `MONGODB_URI` is set, an API integration test also runs against a temporary `careq_test` database on your cluster (created and dropped by the test) with two parents and two centres.

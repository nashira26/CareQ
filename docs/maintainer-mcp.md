# Maintainer MCP server

A local, read-only MCP server for CareQ's maintainer, used from Claude Desktop. It answers questions such as "how many fallbacks this week, and why?" or "what did the last red-team run score?" from MongoDB, with counts and labels only. It is separate from the document-search MCP server (`npm run mcp`).

| Tool | What it returns |
| --- | --- |
| `get_health` | MongoDB reachable (and its ping), the databases read, the newest recorded fallback, when each eval last ran; with `CAREQ_HEALTH_URL`, the live app's public health and which Prepare and Ask flows are live |
| `get_fallback_summary(days?)` | Ask CareQ and Prepare with AI fallbacks over 1–90 days (default 7), counted by feature, flow, step, cause, model and day |
| `get_latest_eval_summary(kind?)` | The newest `eval`, `eval-prepare` and `redteam` summary numbers |
| `get_index_coverage` | Policy index: chunks with and without embeddings, vector index status, each operator's handbook, each demo centre with its operator (from the open data) and, if its handbook is indexed, the operator it is filed under, and a count of centres' own uploaded chunks |

**What it never returns:** questions, answers, notes, file names, child or parent details, centres' own documents, or the connection string. Each tool only calls a function in `server/adminSummary.ts`, which reads only the listed fields and filters them again. There are no write tools.

**Read-only, three ways:** it connects with a MongoDB user that has only the `read` role, it checks this at startup and refuses to start if the user can do anything else, and it does not load the repo's `.env` (so the app's read-write connection string is never used).

## 1. Create the read-only MongoDB user (Atlas)

1. Atlas → your project → **Database Access** → **Add New Database User**.
2. Authentication: **Password**. Username e.g. `careq-maintainer`; let Atlas generate a password.
3. **Database User Privileges** → **Add Specific Privilege**:
   - `read` on database `careq_dev` (leave the collection empty)
   - `read` on database `careq_local` (leave the collection empty)
4. **Add User**.

Leave **Network Access** as it is. IP access applies to the whole project, so narrowing it would also block Cloud Run, which has no fixed outbound IP address. The protection here is the user's privileges: this user can only read those two databases.

Copy the connection string (Connect → Drivers) and put this user's name and password in it. Keep it out of the repo: it goes only into Claude Desktop's config below.

Which database holds what (as CareQ is set up: locally `MONGODB_DB=careq_local`, `MONGODB_POLICY_DB=careq_dev`; on Cloud Run both `careq_dev`; check `MONGODB_DB` and `MONGODB_POLICY_DB` in the Cloud Run service's variables if unsure):

| Setting | Database | Collection | Written by |
| --- | --- | --- | --- |
| `MAINTAINER_APP_DB` | `careq_dev` | `fallbackEvents` | the live server (Cloud Run) |
| `MAINTAINER_EVAL_DB` | `careq_local` | `evalSummaries` | `npm run eval` / `npm run eval:redteam` on your machine |
| `MAINTAINER_POLICY_DB` | `careq_dev` | `policyChunks` | `npm run build:index` |

`npm run eval` and `npm run eval:redteam` save a summary after each run. For runs from before that, `npm run backfill:eval-summaries` saves the latest saved run of each kind once (no Gemini calls; `--dry-run` to preview; a run already saved is skipped). The red-team run's length and configured models weren't kept, so they stay empty.

## 2. Add it to Claude Desktop (Windows)

Claude Desktop → Settings → Developer → **Edit Config** opens `claude_desktop_config.json`. Open it this way: where the file lives depends on how Claude Desktop was installed (e.g. `%APPDATA%\Claude\` for one install, a folder under `%LOCALAPPDATA%` for another). Add the `careq-maintainer` entry, keeping any servers already there, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "careq-maintainer": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\path\\to\\CareQ\\node_modules\\tsx\\dist\\cli.mjs",
        "C:\\path\\to\\CareQ\\scripts\\maintainer-mcp.ts"
      ],
      "env": {
        "MAINTAINER_MONGODB_URI": "mongodb+srv://careq-maintainer:<password>@<your-cluster>.mongodb.net/",
        "MAINTAINER_APP_DB": "careq_dev",
        "MAINTAINER_EVAL_DB": "careq_local",
        "MAINTAINER_POLICY_DB": "careq_dev"
      }
    }
  }
}
```

- Replace `C:\\path\\to\\CareQ` with the repo's full path (double backslashes in JSON). Full paths, because Claude Desktop doesn't start the server from the repo folder. `C:\\Program Files\\nodejs\\node.exe` is Node's default location; `where node` shows yours.
- Optional: add `"CAREQ_HEALTH_URL": "https://careq-485133966398.northamerica-northeast2.run.app"` to `env` to include the live app's public `/api/health` and `/api/config` in `get_health`. Off when not set.
- `npm install` must have been run in the repo (the server uses its `node_modules`).

This command was checked on Windows from outside the repo folder: it starts, speaks MCP over stdio, lists the four tools and answers them; with no settings it exits with a message naming what's missing; with the app's own (read-write) connection string it refuses to start.

## 3. Use it

Ask Claude, for example: "Using careq-maintainer, how many fallbacks in the last 7 days, by cause?", "What did the latest red-team run score?", "Which demo centres have no indexed handbook?"

## If it doesn't start

Claude Desktop → Settings → Developer shows the server's log (stderr). Every line starts with `[careq-maintainer]`:

- `… is not set`: a setting is missing from `env`.
- `could not connect to MongoDB (MongoServerSelectionError)`: wrong connection string, or the cluster can't be reached.
- `the user can do more than read (…)`: the connection string's user has more than the `read` role; use the read-only user.
- `vectorIndex: "unknown"` in `get_index_coverage`: the read-only user may not list Atlas search indexes; the chunk counts still work.

To try it without Claude Desktop: `npx @modelcontextprotocol/inspector npx tsx scripts/maintainer-mcp.ts`, with the same settings set in that terminal.

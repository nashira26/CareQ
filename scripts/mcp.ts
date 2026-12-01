/**
 * Start CareQ's MCP server over stdio (see server/mcpServer.ts).
 *
 *   npm run mcp
 *
 * Where it reads documents from (read-only):
 *   MONGODB_URI set     -> the published policy index in MONGODB_POLICY_DB (or MONGODB_DB)
 *   otherwise           -> data/index/policyChunks.json from npm run build:index (or CAREQ_INDEX_FILE)
 * With GEMINI_API_KEY, questions are embedded for vector search; without it, keyword search is used.
 *
 * stdout carries the MCP protocol, so this script only logs to stderr.
 */
import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import { MongoClient } from "mongodb";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCareqMcpServer } from "../server/mcpServer";
import {
	MemoryQueryStore,
	MongoQueryStore,
	RetrieverDeps,
	StoredChunk,
	geminiQueryEmbedder,
	memoryChunkSource,
	mongoChunkSource,
} from "../server/retrieval";
import { policyDbName } from "../server/dbNames";

const log = (msg: string) => console.error(`[careq-mcp] ${msg}`);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function buildDeps(): Promise<{
	deps: RetrieverDeps;
	close: () => Promise<void>;
}> {
	const embed = process.env.GEMINI_API_KEY
		? geminiQueryEmbedder(
				new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
		  )
		: undefined;
	const uri = process.env.MONGODB_URI?.trim();
	const dbName = policyDbName();
	if (uri && dbName) {
		const client = new MongoClient(uri, {
			serverSelectionTimeoutMS: 8000,
			appName: "careq-mcp",
		});
		await client.connect();
		const db = client.db(dbName);
		log(
			`reading the published index from MongoDB "${dbName}" (read-only)${
				embed ? "" : "; no GEMINI_API_KEY, so keyword search only"
			}`
		);
		// createCareqMcpServer drops centres' own uploads; readOnly: the query-embedding cache is never written.
		return {
			deps: {
				source: mongoChunkSource(db),
				embed,
				queryStore: new MongoQueryStore(db, true),
				log,
			},
			close: () => client.close(),
		};
	}
	const file = process.env.CAREQ_INDEX_FILE
		? path.resolve(process.env.CAREQ_INDEX_FILE)
		: path.join(root, "data", "index", "policyChunks.json");
	let chunks: StoredChunk[] = [];
	if (fs.existsSync(file))
		chunks = JSON.parse(fs.readFileSync(file, "utf8")).chunks ?? [];
	else
		log(
			`no MONGODB_URI and no ${path.relative(
				root,
				file
			)}; only the Help FAQ can be searched (run npm run build:index)`
		);
	log(
		`reading ${chunks.length} passages from ${path.relative(root, file)}${
			embed ? "" : " (keyword search: no GEMINI_API_KEY)"
		}`
	);
	return {
		deps: {
			source: memoryChunkSource(chunks),
			embed,
			queryStore: new MemoryQueryStore(),
			log,
		},
		close: async () => {},
	};
}

const { deps, close } = await buildDeps();
const server = createCareqMcpServer(deps);
await server.connect(new StdioServerTransport());
log("ready on stdio");

const shutdown = async () => {
	await server.close().catch(() => {});
	await close().catch(() => {});
	process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

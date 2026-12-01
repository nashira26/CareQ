/**
 * CareQ as a Model Context Protocol (MCP) server: read-only search over the published documents.
 *
 *   MCP client (Claude Desktop, MCP Inspector, …)
 *     └─► list_document_centres()                   centres with an indexed handbook
 *     └─► search_childcare_documents(query, centreId?)
 *            └─► retrieveForAsk()  (the same retrieval Ask CareQ uses: vector + keyword, thresholds)
 *                  └─► passages with document, page, source link and a short verbatim excerpt
 *
 * Only published documents are exposed: centre handbooks, Ontario's licensing manual and the CareQ Help
 * FAQ. Nothing that needs a session is reachable here (no applications, accounts, messages or a centre's
 * own uploads), and nothing is written to the database.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ASK_TOP, AskPassage, excerpt, pageOf, retrieveForAsk } from './askAgent';
import { ChunkSource, PROVINCIAL_LABEL, RetrieverDeps, StoredChunk, documentCentreIds } from './retrieval';
import { DEMO_CENTRES } from '../src/data/demoCentres';

export const MCP_EXCERPT_WORDS = 80;
export const MAX_QUERY_CHARS = 500;

export interface McpPassage {
  rank: number;
  docTitle: string;
  operatorName: string;
  scope: AskPassage['scope'];
  page: string;
  sourceUrl: string | null;
  excerpt: string;
  matchedBy: AskPassage['matchedBy'];
  note?: string;
}

/** A centre's own uploads have operatorId "self-…" (see UPLOADED_CHUNKS); they are never exposed here. */
const isPublished = (c: Pick<StoredChunk, 'operatorId'>) => !c.operatorId?.startsWith('self-');

/** The same source, minus centres' own uploads, for both keyword and vector search. */
export function publishedOnly(source: ChunkSource): ChunkSource {
  const vectorSearch = source.vectorSearch;
  return {
    all: async () => (await source.all()).filter(isPublished),
    ...(vectorSearch ? { vectorSearch: async (v: number[], f: object | undefined, n: number) => (await vectorSearch.call(source, v, f, n)).filter(isPublished) } : {}),
    ...(source.invalidate ? { invalidate: () => source.invalidate?.() } : {}),
  };
}

const centreName = (id: string) => DEMO_CENTRES.find((c) => c.id === id)?.name ?? id;

export const toMcpPassage = (p: AskPassage, i: number): McpPassage => ({
  rank: i + 1,
  docTitle: p.docTitle,
  operatorName: p.operatorName,
  scope: p.scope,
  page: pageOf(p),
  sourceUrl: p.sourceUrl,
  excerpt: excerpt(p.text, MCP_EXCERPT_WORDS),
  matchedBy: p.matchedBy,
  ...(p.scope === 'provincial' ? { note: PROVINCIAL_LABEL } : {}),
});

export function formatPassages(query: string, passages: McpPassage[], notice?: string): string {
  if (!passages.length) return `No published passage clearly matches "${query}".`;
  const lines = passages.map((p) => {
    const where = [p.operatorName, p.docTitle, p.page].filter(Boolean).join(' · ');
    return [`${p.rank}. ${where}${p.note ? ` (${p.note})` : ''}`, `   "${p.excerpt}"`, p.sourceUrl ? `   Source: ${p.sourceUrl}` : '']
      .filter(Boolean)
      .join('\n');
  });
  return [`Passages for "${query}":`, ...lines, ...(notice ? [`Note: ${notice}`] : [])].join('\n\n');
}

export function createCareqMcpServer(rawDeps: RetrieverDeps): McpServer {
  const deps: RetrieverDeps = { ...rawDeps, source: publishedOnly(rawDeps.source) };
  const server = new McpServer({ name: 'careq-documents', version: '1.0.0' });

  server.registerTool(
    'list_document_centres',
    {
      title: 'List centres with documents',
      description: 'Childcare centres in CareQ whose published handbook is indexed. Use an id as centreId in search_childcare_documents.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const ids = documentCentreIds(await deps.source.all());
      const centres = ids.map((id) => ({ id, name: centreName(id) }));
      const text = centres.length
        ? ['Centres with an indexed handbook:', ...centres.map((c) => `- ${c.name} (id: ${c.id})`)].join('\n')
        : 'No centre handbooks are indexed.';
      return { content: [{ type: 'text', text }], structuredContent: { centres } };
    }
  );

  server.registerTool(
    'search_childcare_documents',
    {
      title: 'Search childcare documents',
      description:
        "Search the published childcare documents: a centre's operator handbook (when centreId is given), Ontario's Child Care Centre Licensing Manual and the CareQ Help FAQ. Returns up to 4 passages with document, page and source link. Provincial passages are general Ontario rules; a centre's own policy may differ.",
      inputSchema: {
        query: z.string().trim().min(3).max(MAX_QUERY_CHARS).describe('The question or topic, e.g. "What immunization records do I need?"'),
        centreId: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,40}$/)
          .optional()
          .describe('A centre id from list_document_centres. Omit to search the licensing manual and Help FAQ.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, centreId }) => {
      const { passages, notice } = await retrieveForAsk(query, centreId, deps);
      const out = passages.slice(0, ASK_TOP).map(toMcpPassage);
      return {
        content: [{ type: 'text', text: formatPassages(query, out, notice) }],
        structuredContent: { query, centreId: centreId ?? null, passages: out },
      };
    }
  );

  return server;
}

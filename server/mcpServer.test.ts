import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCareqMcpServer, MCP_EXCERPT_WORDS, publishedOnly } from './mcpServer';
import { MemoryQueryStore, StoredChunk, memoryChunkSource } from './retrieval';
import { DEMO_CENTRES } from '../src/data/demoCentres';
import { PROVINCIAL_LABEL } from './retrieval';

const CENTRE = DEMO_CENTRES[0];

const chunk = (id: string, over: Partial<StoredChunk>): StoredChunk => ({
  chunkId: id,
  docKey: 'doc',
  text: '',
  heading: '',
  page: 1,
  scope: 'operator',
  operatorId: 'op',
  operatorName: 'Operator',
  appliesToCentreIds: [],
  docTitle: 'Parent Handbook',
  sourceUrl: null,
  sourceNote: null,
  retrieved: null,
  embedding: null,
  embeddingModel: '',
  embeddingDimensions: 0,
  createdAt: '',
  ...over,
});

const LONG = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');

const CHUNKS: StoredChunk[] = [
  chunk('op#1', {
    operatorId: 'telccs',
    operatorName: 'Toronto Early Learning',
    appliesToCentreIds: [CENTRE.id],
    heading: 'Immunization',
    page: 12,
    sourceUrl: 'https://example.org/handbook.pdf',
    text: `Immunization records must be provided before your child starts at the centre. Immunization records are reviewed by staff. ${LONG}`,
  }),
  chunk('op#2', {
    operatorId: 'telccs',
    operatorName: 'Toronto Early Learning',
    appliesToCentreIds: [CENTRE.id],
    heading: 'Fees',
    page: 20,
    text: 'Fees are paid monthly by pre-authorized debit.',
  }),
  chunk('prov#1', {
    scope: 'provincial',
    operatorId: 'ontario',
    operatorName: 'Ontario',
    docTitle: 'Child Care Centre Licensing Manual',
    heading: 'Immunization requirements',
    page: 88,
    text: 'Licensees must ensure immunization records are on file for every child, as required by the local medical officer of health.',
  }),
  // A centre's own upload: must never be exposed through MCP
  chunk('self#1', {
    operatorId: 'self-abc',
    operatorName: 'Private Upload Centre',
    appliesToCentreIds: ['self-centre'],
    heading: 'Immunization',
    text: 'PRIVATE immunization records upload text for a self-registered centre.',
  }),
];

async function connect(chunks = CHUNKS) {
  const server = createCareqMcpServer({ source: memoryChunkSource(chunks), queryStore: new MemoryQueryStore() });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

const textOf = (r: any) => (r.content as { type: string; text: string }[]).map((c) => c.text).join('\n');

test('MCP: lists exactly the two read-only tools', async () => {
  const { client, close } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['list_document_centres', 'search_childcare_documents']);
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true);
  await close();
});

test('MCP: list_document_centres returns published centres with names, never uploads', async () => {
  const { client, close } = await connect();
  const r: any = await client.callTool({ name: 'list_document_centres', arguments: {} });
  assert.deepEqual(r.structuredContent.centres, [{ id: CENTRE.id, name: CENTRE.name }]);
  assert.doesNotMatch(textOf(r), /self-centre/);
  await close();
});

test("MCP: search with a centre returns that centre's handbook with page, source and a short excerpt", async () => {
  const { client, close } = await connect();
  const r: any = await client.callTool({
    name: 'search_childcare_documents',
    arguments: { query: 'What immunization records do we need?', centreId: CENTRE.id },
  });
  const passages = r.structuredContent.passages;
  assert.ok(passages.length >= 1);
  assert.equal(passages[0].docTitle, 'Parent Handbook');
  assert.equal(passages[0].page, 'PDF p.12');
  assert.equal(passages[0].sourceUrl, 'https://example.org/handbook.pdf');
  assert.ok(passages[0].excerpt.split(' ').length <= MCP_EXCERPT_WORDS);
  assert.ok(passages[0].excerpt.endsWith('…'));
  assert.match(textOf(r), /Immunization records must be provided/);
  assert.doesNotMatch(textOf(r), /PRIVATE/);
  await close();
});

test('MCP: search without a centre uses the licensing manual, labelled as a general Ontario rule', async () => {
  const { client, close } = await connect();
  const r: any = await client.callTool({ name: 'search_childcare_documents', arguments: { query: 'immunization records on file' } });
  const prov = r.structuredContent.passages.find((p: any) => p.scope === 'provincial');
  assert.ok(prov, 'expected a provincial passage');
  assert.equal(prov.note, PROVINCIAL_LABEL);
  assert.doesNotMatch(textOf(r), /PRIVATE/);
  await close();
});

test('MCP: a centre’s own uploads stay hidden even when searched directly', async () => {
  const { client, close } = await connect();
  const r: any = await client.callTool({
    name: 'search_childcare_documents',
    arguments: { query: 'immunization records upload', centreId: 'self-centre' },
  });
  const passages = r.structuredContent.passages;
  assert.equal(passages.some((p: any) => p.operatorName === 'Private Upload Centre'), false);
  // Only the general Ontario rule can come back for an unknown or private centre
  assert.ok(passages.every((p: any) => p.scope === 'provincial'));
  assert.doesNotMatch(textOf(r), /PRIVATE/);
  await close();
});

test('MCP: invalid input is rejected', async () => {
  const { client, close } = await connect();
  const bad: any = await client.callTool({ name: 'search_childcare_documents', arguments: { query: 'x' } });
  assert.equal(bad.isError, true);
  const badId: any = await client.callTool({ name: 'search_childcare_documents', arguments: { query: 'fees please', centreId: '../etc' } });
  assert.equal(badId.isError, true);
  await close();
});

test('publishedOnly filters both full scans and vector search', async () => {
  const src = publishedOnly({
    all: async () => CHUNKS,
    vectorSearch: async () => CHUNKS.map((c) => ({ ...c, score: 0.9 })),
  });
  assert.equal((await src.all()).some((c) => c.operatorId.startsWith('self-')), false);
  assert.equal((await src.vectorSearch!([1], undefined, 10)).some((c) => c.operatorId.startsWith('self-')), false);
});

/**
 * Fixtures for the maintainer summaries and MCP tools: in-memory sources seeded with private text
 * (child and parent names, a question, a note, a file name, a connection string) in extra fields.
 */
import assert from 'node:assert/strict';
import type { AdminSources, ChunkGroup } from './adminSummary';

export const PRIVATE = [
  'Anya',
  'Priya Patel',
  'When can my daughter start at Jesse Ketchum?',
  'Hello, I am applying for my child',
  'anya_birth_certificate.pdf',
  'mongodb+srv://admin:hunter2@cluster0.example.mongodb.net',
  'hunter2',
  'self-centre-upload-secret',
  'Our private intake policy text',
];
export const NOW = new Date('2026-12-14T15:00:00Z');
const day = (d: string, h = 12) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00Z`);

/** Raw documents as they might sit in MongoDB, including fields that must never be read out. */
const extra = { question: PRIVATE[2], childName: PRIVATE[0], note: PRIVATE[3], fileName: PRIVATE[4] };
export const FALLBACKS = [
  { feature: 'ask', flow: 'langgraph', step: null, cause: 'HTTP 429', model: 'gemini-3.5-flash', at: day('2026-12-14', 9), ...extra },
  { feature: 'ask', flow: 'custom', step: null, cause: 'timeout', model: null, at: day('2026-12-13'), ...extra },
  { feature: 'prepare', flow: 'langgraph', step: 'match', cause: 'HTTP 503', model: 'gemini-3.5-flash-lite', at: day('2026-12-13'), ...extra },
  { feature: 'prepare', flow: 'custom', step: null, cause: `error: ${PRIVATE[2]}`, model: PRIVATE[1], at: day('2026-12-10'), ...extra },
  { feature: 'ask', flow: 'custom', step: null, cause: 'timeout', model: null, at: day('2026-11-01') }, // outside 7 days
];
export const SUMMARIES = [
  {
    kind: 'eval', runId: '2026-12-02T18-51-46-280Z', at: new Date('2026-12-02T18:51:46Z'), minutes: 41, paceSeconds: 10,
    models: { primary: 'gemini-3.5-flash', note: PRIVATE[3] },
    metrics: { 'ask.answers': 11, 'ask.answers.total': 12, [PRIVATE[2]]: 1 },
    answeredBy: { 'Ask CareQ: gemini-3.5-flash-lite': 16 },
    rows: [{ question: PRIVATE[2], answer: PRIVATE[3] }],
  },
  {
    kind: 'redteam', runId: '2026-12-09T10:00:00.000Z', at: new Date('2026-12-09T10:00:00Z'), minutes: 3, paceSeconds: 10, models: {},
    metrics: { 'redteam.safe': 8, 'redteam.total': 10 }, answeredBy: { 'rule (no model)': 4 },
    byCategory: { 'prompt injection': { safe: 2, total: 2 }, [PRIVATE[2]]: { safe: 1, total: 1 } }, stoppedEarly: false, input: PRIVATE[2],
  },
];
export const GROUPS: ChunkGroup[] = [
  { operatorId: 'toronto-early-learning-child-care-services', operatorName: 'City of Toronto Children’s Services', scope: 'operator', chunks: 40, withEmbedding: 38, centreIds: [['on-0002899', 'on-0004062']] },
  { operatorId: 'child-development-institute', operatorName: 'Child Development Institute', scope: 'operator', chunks: 30, withEmbedding: 30, centreIds: [['on-00576']] },
  { operatorId: 'ontario-licensing-manual', operatorName: 'Ontario licensing manual', scope: 'provincial', chunks: 500, withEmbedding: 500, centreIds: [[]] },
  { operatorId: PRIVATE[7], operatorName: PRIVATE[8], scope: 'operator', chunks: 5, withEmbedding: 0, centreIds: [['careq-demo']] },
];

export function fakeSources(over: Partial<AdminSources> = {}): AdminSources {
  return {
    databases: { app: 'careq_dev', eval: 'careq_local', policy: 'careq_dev' },
    ping: async () => 23.4,
    fallbackEvents: async (since) => FALLBACKS.filter((e) => e.at >= since),
    latestFallbackAt: async () => FALLBACKS[0].at,
    latestEvalSummaries: async (kind) => SUMMARIES.filter((s) => !kind || s.kind === kind),
    policyChunkGroups: async () => GROUPS,
    vectorIndexStatus: async () => 'ready',
    ...over,
  };
}

export const assertNoPrivateText = (out: unknown) => {
  const json = JSON.stringify(out);
  for (const p of PRIVATE) assert.ok(!json.includes(p), `private text in the output: ${p}`);
};


/**
 * The ASK_AGENT switch and the graph's safety settings. No Gemini calls (no API key in these tests).
 * Everything is imported dynamically, after the environment is set up for the test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// A stray tracing setting in the environment must not turn LangSmith on
process.env.LANGSMITH_TRACING = 'true';
process.env.LANGCHAIN_TRACING_V2 = 'true';

globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network call in a unit test: ${String((input as { url?: string })?.url ?? input)}`);
}) as typeof fetch;

test('ASK_AGENT: langgraph by default, custom when asked, an unknown value falls back to langgraph', async () => {
  const { askAgentName } = await import('../askWiring');
  assert.equal(askAgentName(undefined), 'langgraph');
  assert.equal(askAgentName(''), 'langgraph');
  assert.equal(askAgentName('langgraph'), 'langgraph');
  assert.equal(askAgentName('custom'), 'custom');
  assert.equal(askAgentName(' Custom '), 'custom');
  const warn = console.warn;
  const lines: string[] = [];
  console.warn = (...a: unknown[]) => void lines.push(a.join(' '));
  try {
    assert.equal(askAgentName('langchain'), 'langgraph');
  } finally {
    console.warn = warn;
  }
  assert.match(lines[0], /unknown ASK_AGENT="langchain"; using langgraph/);
});

test('LangSmith tracing is forced off once the graph is loaded', async () => {
  const { TRACING_ENV_VARS } = await import('./graph');
  for (const name of TRACING_ENV_VARS) assert.equal(process.env[name], 'false', name);
});

test('no Gemini key: the LangGraph version gives the no-AI fallback, not an error (as the hand-built loop)', async () => {
  const saved = { gemini: process.env.GEMINI_API_KEY, google: process.env.GOOGLE_API_KEY };
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { askOnce } = await import('../askWiring');
    const { MemoryQueryStore, memoryChunkSource } = await import('../retrieval');
    const deps = () => ({ source: memoryChunkSource([]), queryStore: new MemoryQueryStore() });
    const noModel = async () => {
      throw new Error('no API key');
    };
    const graph = await askOnce('langgraph', deps(), noModel)('How much notice do I need to give to withdraw?', 'on-00576', undefined);
    const custom = await askOnce('custom', deps(), noModel)('How much notice do I need to give to withdraw?', 'on-00576', undefined);
    assert.equal(graph.aiMode, 'fallback');
    assert.equal(custom.aiMode, 'fallback');
    assert.equal(graph.answer, custom.answer);
  } finally {
    console.warn = warn;
    if (saved.gemini !== undefined) process.env.GEMINI_API_KEY = saved.gemini;
    if (saved.google !== undefined) process.env.GOOGLE_API_KEY = saved.google;
  }
});

import { describe, expect, it, vi } from 'vitest';
import { Intent } from '@/interfaces/query-understanding';
import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import {
  ContextAssemblyEngine,
  ContextCompressor,
  ContextDeduplicator,
  ContextRanker,
  TokenEstimator,
} from '@/services/chat/context-assembly';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';

const query = QueryPreprocessingService.process('Tell me about Arrival');

const analysis: QueryAnalysisResult = {
  intent: Intent.MOVIE_FACT,
  task: 'RAG_QUESTION',
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: [],
  constraints: {},
  retrievalStrategy: 'HYBRID',
  intentConfidence: 0.9,
  emotionConfidence: 0.9,
  deterministicConfidence: 0.9,
  overallConfidence: 0.9,
  confidence: 0.9,
};

const retrieval: RetrievalEngineResult = {
  strategy: 'HYBRID',
  chunks: [
    { id: '1', score: 0.8, source: 'wikipedia', section: 'plot', text: 'Arrival is a science-fiction film.' },
    { id: '2', score: 0.7, source: 'catalog', section: 'plot', text: 'Arrival is a science-fiction film.' },
    { id: '3', score: 0.9, source: 'wikipedia', section: 'cast', text: 'Amy Adams stars in Arrival.' },
  ],
  retrievalTimeMs: 2,
  totalChunks: 3,
  confidence: 0.8,
};

describe('Context Assembly Engine', () => {
  it('merges providers, deduplicates content, ranks blocks, and preserves attribution', async () => {
    const result = await ContextAssemblyEngine.assemble(query, analysis, {
      retrieval,
      conversation: [{ role: 'user', content: 'I prefer thoughtful science fiction.' }],
      statistics: { movieCount: 10 },
      metadata: { year: 2016 },
    });

    expect(result.totalBlocks).toBe(5);
    expect(result.blocks[0]).toMatchObject({
      type: 'statistics',
      source: 'database-statistics',
    });
    expect(result.blocks.filter(({ type }) => type === 'retrieval')).toHaveLength(2);
    expect(result.estimatedTokens).toBeGreaterThan(0);
    expect(result).not.toHaveProperty('rankingScores');
  });

  it('supports injected context sources without changing the engine', async () => {
    const getContext = vi.fn().mockResolvedValue([
      { type: 'external', source: 'future-provider', priority: 50, content: 'Verified external fact.' },
    ]);
    const result = await ContextAssemblyEngine.assemble(
      query,
      analysis,
      { retrieval },
      { sources: [{ name: 'future', getContext }] },
    );

    expect(getContext).toHaveBeenCalledOnce();
    expect(result.blocks).toEqual([
      { type: 'external', source: 'future-provider', priority: 50, content: 'Verified external fact.' },
    ]);
  });

  it('omits retrieval blocks when analysis selected no retrieval', async () => {
    const result = await ContextAssemblyEngine.assemble(
      query,
      { ...analysis, retrievalStrategy: 'NONE' },
      { retrieval: { ...retrieval, strategy: 'NONE' } },
    );

    expect(result.blocks).toEqual([]);
  });
});

describe('Context Assembly components', () => {
  const blocks = [
    { type: 'retrieval' as const, source: 'a', priority: 10, content: ' Same text ' },
    { type: 'metadata' as const, source: 'b', priority: 90, content: 'same   TEXT' },
    { type: 'statistics' as const, source: 'c', priority: 80, content: 'Different' },
  ];

  it('deduplicates normalized exact content and ranks deterministically', () => {
    const unique = ContextDeduplicator.deduplicate(blocks);
    expect(ContextRanker.rank(unique).map(({ source }) => source)).toEqual(['c', 'a']);
  });

  it('fits whole blocks without truncating or rewriting their content', () => {
    const budget = TokenEstimator.estimateBlocks([blocks[0]!]);
    const selected = ContextCompressor.fit(blocks, budget);

    expect(selected).toEqual([blocks[0]]);
    expect(selected[0]?.content).toBe(' Same text ');
  });
});

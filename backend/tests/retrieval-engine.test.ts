import { describe, expect, it, vi } from 'vitest';
import type { CompactRetrievedChunk, Retriever } from '@/interfaces/retrieval';
import { Intent, type QueryAnalysisResult } from '@/interfaces/query-understanding';
import { QueryPreprocessingService } from '@/services/preprocessing';
import {
  ChunkDeduplicator,
  ResultFusion,
  RetrievalEngine,
  RetrievalStrategyRouter,
} from '@/services/retrieval-engine';

const canonical = QueryPreprocessingService.process('Tell me about the plot of Arrival');
const analysis: QueryAnalysisResult = {
  intent: Intent.SECTION_QUERY,
  task: 'RAG_QUESTION',
  emotion: 'curiosity',
  sentiment: 'NEUTRAL',
  entities: [
    {
      type: 'MOVIE',
      value: 'Arrival',
      normalizedValue: 'Arrival',
      confidence: 0.95,
    },
  ],
  constraints: {},
  retrievalStrategy: 'HYBRID',
  intentConfidence: 0.9,
  emotionConfidence: 0.9,
  deterministicConfidence: 0.9,
  overallConfidence: 0.9,
  confidence: 0.9,
};

const retriever = (
  name: string,
  strategies: QueryAnalysisResult['retrievalStrategy'][],
  chunks: readonly CompactRetrievedChunk[],
): Retriever => ({
  name,
  supports: (strategy) => strategies.includes(strategy),
  retrieve: vi.fn(async () => chunks),
});

describe('Retrieval Engine components', () => {
  it('selects only retrievers supporting the requested strategy', () => {
    const vector = retriever('vector', ['SEMANTIC', 'HYBRID'], []);
    const keyword = retriever('keyword', ['KEYWORD', 'HYBRID'], []);
    const memory = retriever('memory', ['MEMORY'], []);

    expect(
      RetrievalStrategyRouter.select('HYBRID', [vector, keyword, memory]).map(
        ({ name }) => name,
      ),
    ).toEqual(['vector', 'keyword']);
    expect(RetrievalStrategyRouter.select('NONE', [vector, keyword, memory])).toEqual([]);
  });

  it('normalizes and deterministically fuses duplicate IDs', () => {
    expect(
      ResultFusion.fuse([
        [
          { id: 'a', score: 0.4, source: 'one', text: 'A' },
          { id: 'b', score: 0.2, source: 'one', text: 'B' },
        ],
        [{ id: 'a', score: 0.9, source: 'two', text: 'A' }],
      ]),
    ).toEqual([
      { id: 'a', score: 1, source: 'one', text: 'A' },
      { id: 'b', score: 0.5, source: 'one', text: 'B' },
    ]);
  });

  it('deduplicates identical normalized text and keeps the best chunk', () => {
    expect(
      ChunkDeduplicator.deduplicate([
        { id: 'a', score: 0.4, source: 'one', text: 'Same   text' },
        { id: 'b', score: 0.8, source: 'two', text: 'same text' },
      ]),
    ).toEqual([{ id: 'b', score: 0.8, source: 'two', text: 'same text' }]);
  });
});

describe('RetrievalEngine', () => {
  it('executes selected plugins, reranks, limits, and returns a compact DTO', async () => {
    const vector = retriever(
      'pgvector',
      ['HYBRID'],
      [
        {
          id: 'plot',
          score: 0.8,
          source: 'wikipedia',
          section: 'plot',
          text: 'Arrival has a nonlinear plot about language.',
        },
        {
          id: 'duplicate',
          score: 0.5,
          source: 'wikipedia',
          text: 'Duplicate text',
        },
      ],
    );
    const keyword = retriever(
      'bm25',
      ['HYBRID'],
      [
        {
          id: 'other-id',
          score: 0.9,
          source: 'wikipedia',
          text: 'duplicate   text',
        },
      ],
    );
    const unused = retriever('memory', ['MEMORY'], []);

    const result = await RetrievalEngine.retrieve(canonical, analysis, {
      retrievers: [vector, keyword, unused],
      topN: 1,
    });

    expect(vector.retrieve).toHaveBeenCalledOnce();
    expect(keyword.retrieve).toHaveBeenCalledOnce();
    expect(unused.retrieve).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      strategy: 'HYBRID',
      totalChunks: 1,
    });
    expect(result.chunks).toHaveLength(1);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.retrievalTimeMs).toBeGreaterThanOrEqual(0);
    expect(Object.keys(result.chunks[0] ?? {}).sort()).toEqual(
      ['id', 'score', 'source', 'section', 'text'].sort(),
    );
  });

  it('performs no retrieval for NONE', async () => {
    const plugin = retriever('vector', ['HYBRID'], []);
    const result = await RetrievalEngine.retrieve(
      canonical,
      { ...analysis, retrievalStrategy: 'NONE' },
      { retrievers: [plugin] },
    );

    expect(plugin.retrieve).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      strategy: 'NONE',
      chunks: [],
      totalChunks: 0,
      confidence: 0,
    });
  });
});

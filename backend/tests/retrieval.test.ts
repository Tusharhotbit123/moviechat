import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompactRetrievedChunk, Retriever } from '@/interfaces/retrieval';
import { Intent, type QueryAnalysisResult } from '@/interfaces/query-understanding';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { ChatRetrievalService } from '@/services/chat/retrieval';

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

afterEach(() => vi.restoreAllMocks());

describe('ChatRetrievalService', () => {
  it('preserves absolute scores, fuses duplicate IDs, and removes weak evidence', async () => {
    const first = retriever(
      'first',
      ['HYBRID'],
      [
        { id: 'a', score: 0.4, source: 'one', text: 'A' },
        { id: 'b', score: 0.2, source: 'one', text: 'B' },
      ],
    );
    const second = retriever(
      'second',
      ['HYBRID'],
      [{ id: 'a', score: 0.9, source: 'two', text: 'A' }],
    );
    const result = await ChatRetrievalService.retrieve(canonical, analysis, {
      retrievers: [first, second],
      reranker: { rerank: (_query, _analysis, chunks) => chunks },
    });

    expect(result.chunks).toEqual([
      { id: 'a', score: 0.9, source: 'two', text: 'A' },
    ]);
  });

  it('deduplicates identical normalized text and keeps the best chunk', async () => {
    const source = retriever(
      'source',
      ['HYBRID'],
      [
        { id: 'a', score: 0.4, source: 'one', text: 'Same   text' },
        { id: 'b', score: 0.8, source: 'two', text: 'same text' },
      ],
    );
    const result = await ChatRetrievalService.retrieve(canonical, analysis, {
      retrievers: [source],
      reranker: { rerank: (_query, _analysis, chunks) => chunks },
    });

    expect(result.chunks).toEqual([
      { id: 'b', score: 0.8, source: 'two', text: 'same text' },
    ]);
  });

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

    const result = await ChatRetrievalService.retrieve(canonical, analysis, {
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
    const result = await ChatRetrievalService.retrieve(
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

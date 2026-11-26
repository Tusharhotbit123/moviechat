import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompactRetrievedChunk, Retriever } from '@/interfaces/retrieval';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import type { RetrievalStrategy } from '@/interfaces/retrieval';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { ChatRetrievalService } from '@/services/chat/retrieval';

const canonical = QueryPreprocessingService.process('Tell me about the plot of Arrival');
const understanding: QueryUnderstanding = {
  intent: Intent.SECTION_QUERY,
  task: 'RAG_QUESTION',
  entities: [
    {
      type: 'MOVIE',
      name: 'Arrival',
    },
  ],
  filters: {},
};

const retriever = (
  name: string,
  strategies: RetrievalStrategy[],
  chunks: readonly CompactRetrievedChunk[],
): Retriever => ({
  name,
  supports: (strategy) => strategies.includes(strategy),
  retrieve: vi.fn(async () => chunks),
});

afterEach(() => vi.restoreAllMocks());

describe('ChatRetrievalService', () => {
  it('fuses lists by rank so chunks found by several retrievers rank first', async () => {
    const first = retriever(
      'first',
      ['HYBRID'],
      [
        { id: 'b', score: 0.95, source: 'one', text: 'B' },
        { id: 'a', score: 0.4, source: 'one', text: 'A' },
      ],
    );
    const second = retriever(
      'second',
      ['HYBRID'],
      [{ id: 'a', score: 0.02, source: 'two', text: 'A' }],
    );
    const result = await ChatRetrievalService.retrieve(canonical, understanding, {
      retrievers: [first, second],
      reranker: { rerank: (_query, _analysis, chunks) => chunks },
    });

    // Raw scores are on different scales; 'a' wins because both lists found it.
    expect(result.chunks.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(result.chunks[0]?.metadata).toEqual({
      retrievalScores: { first: 0.4, second: 0.02 },
    });
    expect(result.chunks[0]!.score).toBeGreaterThan(result.chunks[1]!.score);
    expect(result.chunks[0]!.score).toBeLessThanOrEqual(1);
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
    const result = await ChatRetrievalService.retrieve(canonical, understanding, {
      retrievers: [source],
      reranker: { rerank: (_query, _analysis, chunks) => chunks },
    });

    expect(result.chunks).toEqual([
      {
        id: 'b',
        score: 1,
        source: 'two',
        text: 'same text',
        metadata: { retrievalScores: { source: 0.8 } },
      },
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
    const unused = retriever('semantic-only', ['SEMANTIC'], []);

    const result = await ChatRetrievalService.retrieve(canonical, understanding, {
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
      ['id', 'metadata', 'score', 'source', 'section', 'text'].sort(),
    );
  });

  it('performs no retrieval for NONE', async () => {
    const plugin = retriever('vector', ['HYBRID'], []);
    const result = await ChatRetrievalService.retrieve(
      canonical,
      { ...understanding, intent: Intent.GENERAL_CHAT, task: 'GREETING' },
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

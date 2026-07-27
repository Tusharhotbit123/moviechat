import { describe, expect, it } from 'vitest';
import type { EvidenceItem } from '@/interfaces/evidence';
import { ContextBuilder, EvidenceAggregator, HeuristicReranker } from '@/services/retrieval';

const item = (overrides: Partial<EvidenceItem> = {}): EvidenceItem => ({
  source: 'wikipedia', movieId: 'movie-1', section: 'Plot', score: 0.8,
  confidence: 0.7, text: 'A dream-sharing team enters layered dreams.',
  metadata: { chunkIndex: 0 },
  provenance: { title: 'Inception', wikipediaUrl: 'https://en.wikipedia.org/wiki/Inception', chunkId: 'chunk-1', documentId: 'document-1', retrievalScore: 0.8 },
  ...overrides,
});

describe('advanced evidence pipeline', () => {
  it('aggregates semantic and structured evidence with provenance and deduplication', () => {
    const document = { id: 'chunk-1', documentId: 'document-1', title: 'Inception', content: 'Dream evidence', sourceUri: 'https://en.wikipedia.org/wiki/Inception', score: 0.8, metadata: { movieId: 'movie-1', section: 'Plot' } };
    const evidence = EvidenceAggregator.aggregate({ structuredData: { movies: [{ id: 'movie-1' }] }, documents: [document, { ...document }], metadata: {} });

    expect(evidence.items).toHaveLength(1);
    expect(evidence.items[0]).toMatchObject({ movieId: 'movie-1', section: 'Plot', provenance: { chunkId: 'chunk-1', retrievalScore: 0.8 } });
  });

  it('turns count-only catalog results into grounded evidence', () => {
    const evidence = EvidenceAggregator.aggregate({ structuredData: { movies: [], count: 3 }, documents: [], metadata: {} });

    expect(evidence.items[0]?.text).toBe('{"count":3}');
    expect(evidence.items[0]?.confidence).toBe(1);
  });

  it('reranks relevant evidence deterministically', async () => {
    const ranked = await HeuristicReranker.rerank('dream ending', [
      item({ text: 'Unrelated production detail.', confidence: 0.8 }),
      item({ text: 'The dream ending remains ambiguous.', confidence: 0.6, provenance: { ...item().provenance, chunkId: 'chunk-2' } }),
    ]);

    expect(ranked[0]?.text).toContain('dream ending');
    expect(ranked[0]?.metadata.rerankerScore).toBeTypeOf('number');
  });

  it('merges neighboring chunks and enforces the context budget', () => {
    const context = ContextBuilder.build([
      item(),
      item({ text: 'The next plot paragraph.', metadata: { chunkIndex: 1 }, provenance: { ...item().provenance, chunkId: 'chunk-2' } }),
      item({ text: 'x'.repeat(500), movieId: 'movie-2', provenance: { ...item().provenance, documentId: 'document-2', chunkId: 'chunk-3' } }),
    ], 300);

    expect(context.documents).toHaveLength(1);
    expect(context.documents[0]?.content).toContain('next plot paragraph');
    expect(context.characterCount).toBe(context.context.length);
    expect(context.characterCount).toBeLessThanOrEqual(300);
  });
});

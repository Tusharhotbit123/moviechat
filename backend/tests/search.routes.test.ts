import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchQuerySchema } from '@/dto/search';
import { VectorRepository } from '@/repositories/rag';
import { searchRoutes } from '@/routes/search';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';

afterEach(() => vi.restoreAllMocks());

describe('search route', () => {
  it('keeps source selection out of the public query contract', () => {
    expect(
      searchQuerySchema.parse({ q: 'Arrival', topK: '5', sourceType: 'tmdb' }),
    ).toEqual({ q: 'Arrival', topK: 5 });
  });

  it('preserves the Wikipedia-only public search policy and response', async () => {
    const embed = vi
      .spyOn(LocalEmbeddingService, 'embed')
      .mockResolvedValue([[0.1, 0.2]]);
    const hybridSearch = vi.spyOn(VectorRepository, 'hybridSearch').mockResolvedValue([
      {
        id: 'included',
        documentId: 'document-1',
        title: 'Arrival',
        content: 'Included result',
        sourceUri: 'wikipedia',
        score: 0.16,
        metadata: {},
      },
      {
        id: 'excluded',
        documentId: 'document-2',
        title: 'Contact',
        content: 'Excluded result',
        sourceUri: 'wikipedia',
        score: 0.15,
        metadata: {},
      },
    ]);
    const app = express();
    app.use('/search', searchRoutes());

    const response = await request(app)
      .get('/search')
      .query({ q: '  Arrival  ', topK: '5', sourceType: 'tmdb' });

    expect(response.status).toBe(200);
    expect(embed).toHaveBeenCalledWith(['Arrival']);
    expect(hybridSearch).toHaveBeenCalledWith([0.1, 0.2], 'Arrival', 5, {
      sourceTypes: ['wikipedia'],
    });
    expect(response.body).toEqual({
      success: true,
      data: [
        {
          id: 'included',
          documentId: 'document-1',
          title: 'Arrival',
          content: 'Included result',
          sourceUri: 'wikipedia',
          score: 0.16,
          metadata: {},
        },
      ],
    });
  });
});

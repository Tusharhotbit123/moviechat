import { describe, expect, it } from 'vitest';
import { CHUNK_FORMAT, LocalEmbeddingService } from '@/services/knowledge/embeddings';

describe('native embedding dimensions', () => {
  it('returns the model output directly at the configured database width', async () => {
    const vectors = await LocalEmbeddingService.embed([
      'A science-fiction movie about traveling through a wormhole.',
    ]);

    expect(LocalEmbeddingService.dimensions).toBe(384);
    expect(LocalEmbeddingService.fingerprint).toBe(
      `Xenova/all-MiniLM-L6-v2@384+${CHUNK_FORMAT}`,
    );
    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(384);
  });
});

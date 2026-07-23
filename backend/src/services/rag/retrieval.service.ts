import type { RetrievalFilter, RetrievedChunk } from '@/interfaces/rag';
import { VectorRepository } from '@/repositories/rag';
import { LocalEmbeddingService } from '@/services/embeddings';

export class RetrievalService {


  static async retrieve(
    query: string,
    options: { topK?: number; filter?: RetrievalFilter } = {},
  ): Promise<RetrievedChunk[]> {
    const normalized = query.trim().slice(0, 2000);
    const [embedding] = await LocalEmbeddingService.embed([normalized]);
    if (!embedding) return [];
    const results = await VectorRepository.hybridSearch(
      embedding,
      normalized,
      Math.min(options.topK ?? 8, 20),
      { ...options.filter, sourceTypes: ['wikipedia'] },
    );

    return results.filter((item) => item.score > 0.15);
  }
}

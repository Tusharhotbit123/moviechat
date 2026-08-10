import type { Request, Response } from 'express';
import type { SearchQueryDto } from '@/dto/search';
import { VectorRepository } from '@/repositories/rag';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';
import { success } from '@/utils';

export class SearchController {
  static async search(req: Request, res: Response) {
    const { q, topK } = req.query as unknown as SearchQueryDto;
    const normalized = q.trim().slice(0, 2000);
    const [embedding] = await LocalEmbeddingService.embed([normalized]);
    if (!embedding) return success(res, []);
    const results = await VectorRepository.hybridSearch(
      embedding,
      normalized,
      Math.min(topK ?? 8, 20),
      { sourceTypes: ['wikipedia'] },
    );

    return success(
      res,
      results.filter((item) => item.score > 0.15),
    );
  }
}

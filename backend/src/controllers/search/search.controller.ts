import type { Request, Response } from 'express';
import { RetrievalService } from '@/services/rag';
import { success } from '@/utils';

export class SearchController {
  static async search(req: Request, res: Response) {
    return success(
      res,
      await RetrievalService.retrieve(String(req.query.q), {
        topK: Number(req.query.topK),
        ...(req.query.sourceType
          ? { filter: { sourceTypes: [String(req.query.sourceType)] } }
          : {}),
      }),
    );
  }
}

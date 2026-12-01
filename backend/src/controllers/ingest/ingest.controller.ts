import type { Request, Response } from 'express';
import { WikipediaIngestionService } from '@/services/ingestion/wikipedia-ingestion.service.js';

/** Starts a Wikipedia ingestion from a movie CSV body and answers 202 straight away; a bad CSV answers 400. */
export class IngestController {

  static start(req: Request, res: Response): void {

    const movies = WikipediaIngestionService.start(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    res.status(202).json({ status: 'started', movies });

  }

}

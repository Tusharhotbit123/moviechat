import express, { Router } from 'express';
import { IngestController } from '@/controllers/ingest';

/** The body is the raw movie CSV (`content-type: text/csv`, up to 10 MB). */
export const ingestRouter = Router();

ingestRouter.post('/', express.raw({ type: 'text/csv', limit: '10mb' }), (req, res) => IngestController.start(req, res));

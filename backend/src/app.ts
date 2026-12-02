import cors from 'cors';
import express from 'express';
import { connectDatabase, env } from '@/config';
import { errorHandler, notFound } from '@/config/errors';
import { logger, requestLogger } from '@/config/logger';
import { chatRouter } from '@/routes/chat';
import { healthRouter } from '@/routes/health';
import { ingestRouter } from '@/routes/ingest';
import { GenerationService } from '@/services/chat/4Generation/index.js';
import { LocalEmbeddingService } from '@/services/ingestion/localEmbedding.service.js';

/** The Express app without a listener: `server.ts` listens locally, `api/index.js` hands it to Vercel. */
const app = express();

app.disable('x-powered-by');
app.use(cors({ origin: env.CORS_ORIGINS.split(',').map((origin) => origin.trim()) })); // cors policy
app.use(requestLogger);
app.use(express.json({ limit: '1mb' }));

// embedding model config load
await LocalEmbeddingService.validateConfiguration();

// database config:postgres
await connectDatabase();

// current live apis; ingestion runs locally only (it writes files and outlives a serverless request)
app.use('/health', healthRouter);
app.use('/api/chat', chatRouter);
if (env.NODE_ENV !== 'production') app.use('/api/ingest', ingestRouter);

// error handling
app.use(notFound);
app.use(errorHandler);

// current llm provider and subsquent fallback options
logger.info({ models: GenerationService.endpoints.map(({ model }) => model) }, 'LLM endpoints');

export default app;

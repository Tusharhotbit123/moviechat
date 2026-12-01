import cors from 'cors';
import express from 'express';
import { connectDatabase, env } from '@/config';
import { errorHandler, notFound } from '@/config/errors';
import { logger, requestLogger } from '@/config/logger';
import { LlmClient } from '@/config/llm/llm.client.js';
import { chatRouter } from '@/routes/chat';
import { healthRouter } from '@/routes/health';
import { ingestRouter } from '@/routes/ingest';
import { LocalEmbeddingService } from '@/services/ingestion/local-embedding.service.js';

const app = express();

app.disable('x-powered-by');
app.use(cors({ origin: env.CORS_ORIGINS.split(',').map((origin) => origin.trim()) })); // cors policy
app.use(express.json({ limit: '1mb' }));
app.use(requestLogger);

// embedding model config load
await LocalEmbeddingService.validateConfiguration();

// database config:postgres
await connectDatabase();

// current live apis
app.use('/health', healthRouter);
app.use('/api/chat', chatRouter);
app.use('/api/ingest', ingestRouter);

// error handling
app.use(notFound);
app.use(errorHandler);

// current llm provider and subsquent fallback options
const [answer, fallback] = LlmClient.endpoints();
logger.info({ answer: `${answer?.provider}:${answer?.model}`, fallback: fallback && `${fallback.provider}:${fallback.model}` }, 'LLM endpoints');

// server process entry
app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'MovieChat API listening'));

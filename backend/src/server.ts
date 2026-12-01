import { createServer } from 'node:http';
import { createApp } from '@/app.js';
import { env } from '@/config/env.js';
import { connectDatabase, disconnectDatabase } from '@/config';
import { logger } from '@/config/logger';
import { LocalEmbeddingService } from '@/services/ingestion/local-embedding.service.js';
import { LlmClient } from '@/config/llm/llm.client.js';

await LocalEmbeddingService.validateConfiguration();
await connectDatabase();
const [answer, fallback] = LlmClient.endpoints();
logger.info(
  {
    answerProvider: answer?.provider,
    answerModel: answer?.model,
    fallback: fallback?.provider,
  },
  `Answer model: ${answer?.provider}:${answer?.model}${fallback ? ` (fallback ${fallback.provider}:${fallback.model})` : ''}`,
);

const server = createServer(createApp());

server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'MovieChat API listening'));
let shuttingDown = false;

const shutdown = (signal: string) => {

  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown');
  server.close(() => {

    void disconnectDatabase().finally(() => process.exit(0));

  });
  setTimeout(() => process.exit(1), 10_000).unref();

};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (error) => {

  logger.fatal({ error }, 'Uncaught exception');
  shutdown('uncaughtException');

});
process.on('unhandledRejection', (error) => {

  logger.fatal({ error }, 'Unhandled rejection');
  shutdown('unhandledRejection');

});

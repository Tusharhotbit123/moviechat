import { createServer } from 'node:http';
import { createApp } from '@/app.js';
import { env } from '@/config/env.js';
import { connectDatabase, disconnectDatabase } from '@/config';
import { redis } from '@/config';
import { logger } from '@/logger';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';
import { LLMFactory } from '@/gateways/llm';
import { ModelManager } from '@/services/chat/query-understanding/model-manager.service.js';

await Promise.all([
  ModelManager.validateConfiguration(),
  LocalEmbeddingService.validateConfiguration(),
]);
await connectDatabase();
await redis.ping();
await LLMFactory.initialize();

const server = createServer(createApp());

server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'MovieChat API listening'));
let shuttingDown = false;

const shutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown');
  server.close(() => {
    void Promise.all([
      disconnectDatabase(),
      redis.quit(),
      ModelManager.dispose(),
    ]).finally(() => process.exit(0));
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

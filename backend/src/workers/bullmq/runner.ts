import { UnrecoverableError, Worker, type Job as BullJob } from 'bullmq';
import { prisma, connectDatabase, disconnectDatabase } from '@/config';
import { bullConnection, redis } from '@/config';
import { env } from '@/config/env.js';
import { QUEUES } from '@/constants';
import { BadRequestException } from '@/exceptions';
import { logger } from '@/logger';
import { LocalEmbeddingService } from '@/services/embeddings';
import { EtlService, LiveMovieSyncService } from '@/services/embeddings';
import { GroqChatService } from '@/services/chat';
import { queues } from '@/queues';

await connectDatabase();
const workers: Worker[] = [];

const work = (
  queue: string,
  processor: (data: Record<string, unknown>, job: BullJob) => Promise<unknown>,
  persistUnlinked = false,
) => {
  const worker = new Worker(
    queue,
    async (job) => {
      logger.info({ queue, jobId: job.id, name: job.name }, 'Job started');
      await job.log(`${new Date().toISOString()}  Started ${job.name} on ${queue}`);
      const data = job.data as unknown as Record<string, unknown>;
      let dbJobId = typeof data.dbJobId === 'string' ? data.dbJobId : undefined;
      try {
        if (!dbJobId && persistUnlinked) {
          const record = await prisma.job.create({
            data: {
              queue,
              name: job.name,
              bullJobId: job.id ?? null,
              payload: data as never,
            },
          });
          dbJobId = record.id;
        }
        if (dbJobId)
          await prisma.job.update({
            where: { id: dbJobId },
            data: {
              status: 'ACTIVE',
              startedAt: new Date(),
              attempts: { increment: 1 },
              error: null,
            },
          });
        const result = await processor(data, job);
        await job.log(`${new Date().toISOString()}  Completed ${job.name}`);
        if (dbJobId) await redis.del(`job-control:${dbJobId}`);
        if (dbJobId)
          await prisma.job.update({
            where: { id: dbJobId },
            data: {
              status: 'COMPLETED',
              result: result as never,
              completedAt: new Date(),
            },
          });
        logger.info({ queue, jobId: job.id }, 'Job completed');

        return result;
      } catch (error) {
        await job.log(
          `${new Date().toISOString()}  Failed ${job.name}: ${error instanceof Error ? error.message : 'Unknown error'}`,
        );
        if (dbJobId) await redis.del(`job-control:${dbJobId}`);
        if (dbJobId)
          await prisma.job.update({
            where: { id: dbJobId },
            data: {
              status: 'FAILED',
              error: error instanceof Error ? error.message : 'Unknown error',
              completedAt: new Date(),
            },
          });
        logger.error({ queue, jobId: job.id, error }, 'Job failed');
        if (error instanceof BadRequestException)
          throw new UnrecoverableError(error.message);
        throw error;
      }
    },
    { connection: bullConnection, concurrency: 4 },
  );
  workers.push(worker);
};

work(QUEUES.embeddings, async ({ texts }) =>
  LocalEmbeddingService.embed(texts as string[]),
);
work(QUEUES.knowledgeEtl, async ({ type, input, dbJobId }, job) => {
  let lastLoggedPercent = -1;
  const linkedJobId = typeof dbJobId === 'string' ? dbJobId : undefined;

  return EtlService.ingest(
    String(type),
    input,
    async (processed, total) => {
      const progress = (processed / total) * 100;
      if (processed === 1 || processed % 250 === 0 || processed === total) {
        await job.updateProgress(Number(progress.toFixed(2)));
        if (linkedJobId && (await redis.get(`job-control:${linkedJobId}`)) === 'paused') {
          await job.log(
            `${new Date().toISOString()}  Import paused at document ${processed.toLocaleString()}`,
          );
          while ((await redis.get(`job-control:${linkedJobId}`)) === 'paused')
            await new Promise((resolve) => setTimeout(resolve, 1000));
          await job.log(`${new Date().toISOString()}  Import resumed`);
        }
      }
      const wholePercent = Math.floor(progress);
      if (wholePercent <= lastLoggedPercent && processed !== total) return;
      lastLoggedPercent = wholePercent;
      await job.log(
        `${new Date().toISOString()}  Indexed ${processed.toLocaleString()} / ${total.toLocaleString()} documents (${progress.toFixed(1)}%)`,
      );
    },
    async (message) => {
      await job.log(`${new Date().toISOString()}  Warning: ${message}`);
    },
  );
});
work(
  QUEUES.movieSync,
  async (data, job) =>
    LiveMovieSyncService.sync(
      {
        mode: data.mode === 'search' ? 'search' : 'feed',
        ...(typeof data.query === 'string' ? { query: data.query } : {}),
        pages: typeof data.pages === 'number' ? data.pages : env.ETL_LIVE_SYNC_PAGES,
      },
      async (progress) => job.updateProgress(progress),
    ),
  true,
);
work(QUEUES.cleanup, async () => {
  const now = new Date();
  const [tokens, sessions] = await prisma.$transaction([
    prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: now } },
          { revokedAt: { not: null, lt: new Date(Date.now() - 30 * 86_400_000) } },
        ],
      },
    }),
  ]);

  return { tokens: tokens.count, sessions: sessions.count };
});
work(QUEUES.summary, async ({ conversationId }) => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: String(conversationId) },
    include: { messages: { orderBy: { createdAt: 'asc' }, take: 100 } },
  });
  if (!conversation) return null;
  const summary = await GroqChatService.complete([
    {
      role: 'system',
      content: 'Summarize this movie conversation faithfully in under 300 words.',
    },
    {
      role: 'user',
      content: conversation.messages.map((m) => `${m.role}: ${m.content}`).join('\n'),
    },
  ]);
  await prisma.conversation.update({ where: { id: conversation.id }, data: { summary } });

  return { summary };
});
let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Worker shutdown started');
  try {
    await Promise.all(workers.map((worker) => worker.close()));
    await Promise.all(Object.values(queues).map((queue) => queue.close()));
    if (redis.status !== 'end') await redis.quit();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    logger.error({ error }, 'Worker shutdown failed');
    process.exit(1);
  }
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
if (env.ETL_LIVE_SYNC_ENABLED && env.TMDB_API_TOKEN) {
  await queues.movieSync.upsertJobScheduler(
    'tmdb-live-feed',
    { pattern: env.ETL_LIVE_SYNC_CRON },
    {
      name: 'scheduled-live-feed',
      data: {
        mode: 'feed',
        pages: env.ETL_LIVE_SYNC_PAGES,
      },
      opts: { attempts: 3, backoff: { type: 'exponential', delay: 10_000 } },
    },
  );
  logger.info({ pattern: env.ETL_LIVE_SYNC_CRON }, 'TMDB live-feed scheduler ready');
}
logger.info({ queues: Object.values(QUEUES) }, 'Workers running');

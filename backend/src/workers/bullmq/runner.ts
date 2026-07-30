import { UnrecoverableError, Worker, type Job as BullJob } from 'bullmq';
import { prisma, connectDatabase, disconnectDatabase } from '@/config';
import { bullConnection, redis } from '@/config';
import { env } from '@/config/env.js';
import { QUEUES } from '@/constants';
import { BadRequestException } from '@/exceptions';
import { logger } from '@/logger';
import { LocalEmbeddingService } from '@/services/embeddings';
import { EtlService } from '@/services/embeddings';
import type { IngestionEvent } from '@/services/wikipedia';
import { LlmChatService } from '@/services/chat';
import { queues } from '@/queues';

await LocalEmbeddingService.validateConfiguration();
await connectDatabase();
await redis.ping();
const workers: Worker[] = [];
const controlKey = (id: string) => `job-control:${id}`;

const isPaused = (id?: string) =>
  id
    ? redis.get(controlKey(id)).then((value) => value === 'paused')
    : Promise.resolve(false);

const waitWhilePaused = async (id: string, job: BullJob, processed?: number) => {
  if (!(await isPaused(id))) return;
  await prisma.job.updateMany({
    where: { id, status: { in: ['WAITING', 'ACTIVE'] } },
    data: { status: 'PAUSED' },
  });
  await job.log(
    `${new Date().toISOString()}  Import paused${processed === undefined ? '' : ` at document ${processed.toLocaleString()}`}`,
  );
  while (await isPaused(id)) await new Promise((resolve) => setTimeout(resolve, 1000));
  await prisma.job.updateMany({
    where: { id, status: 'PAUSED' },
    data: { status: 'ACTIVE' },
  });
  await job.log(`${new Date().toISOString()}  Import resumed`);
};

const work = (
  queue: string,
  processor: (data: Record<string, unknown>, job: BullJob) => Promise<unknown>,
  persistUnlinked = false,
  concurrency = 4,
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

        if (dbJobId) {
          const paused = await isPaused(dbJobId);
          await prisma.job.update({
            where: { id: dbJobId },
            data: {
              status: paused ? 'PAUSED' : 'ACTIVE',
              startedAt: new Date(),
              attempts: { increment: 1 },
              error: null,
            },
          });
        }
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
    { connection: bullConnection, concurrency },
  );
  workers.push(worker);
};

work(QUEUES.embeddings, async ({ texts }) =>
  LocalEmbeddingService.embed(texts as string[]),
);
work(
  QUEUES.knowledgeEtl,
  async ({ type, input, dbJobId }, job) => {
    let lastLoggedPercent = -1;
    const linkedJobId = typeof dbJobId === 'string' ? dbJobId : undefined;
    const startedAt = Date.now();
    const movies = new Map<number, IngestionEvent>();
    let snapshot: Record<string, unknown> = {
      total: 0,
      completed: 0,
      failed: 0,
      skipped: 0,
      imported: 0,
      totalChunks: 0,
      totalEmbeddings: 0,
      movies: [],
      startedAt: new Date(startedAt).toISOString(),
    };
    if (linkedJobId) await waitWhilePaused(linkedJobId, job);

    await EtlService.ingest(
      String(type),
      input,
      async (processed, total) => {
        const progress = (processed / total) * 100;
        if (processed === 1 || processed % 250 === 0 || processed === total) {
          await job.updateProgress(Number(progress.toFixed(2)));
          if (linkedJobId) await waitWhilePaused(linkedJobId, job, processed);
        }
        const wholePercent = Math.floor(progress);
        if (wholePercent <= lastLoggedPercent && processed !== total) return;
        lastLoggedPercent = wholePercent;
        await job.log(
          `${new Date().toISOString()}  Indexed ${processed.toLocaleString()} / ${total.toLocaleString()} documents (${progress.toFixed(1)}%)`,
        );
      },
      async (message) => {
        await job.log(`${new Date().toISOString()}  ${message}`);
      },
      async (event) => {
        movies.set(event.index, event);
        const values = [...movies.values()].sort((a, b) => a.index - b.index);
        const imported = values.filter((item) => item.stage === 'completed').length;
        const failed = values.filter((item) => item.stage === 'failed').length;
        const skipped = values.filter((item) => item.stage === 'skipped').length;
        const processed = imported + failed + skipped;
        const elapsedMs = Date.now() - startedAt;
        snapshot = {
          total: event.total,
          completed: processed,
          imported,
          failed,
          skipped,
          currentMovie: ['completed', 'failed', 'skipped'].includes(event.stage)
            ? null
            : `${event.movie} (${event.year})`,
          currentStage: event.stage,
          totalChunks: values.reduce(
            (sum, item) => sum + (item.stage === 'completed' ? (item.chunks ?? 0) : 0),
            0,
          ),
          totalEmbeddings: values.reduce(
            (sum, item) => sum + (item.stage === 'completed' ? (item.chunks ?? 0) : 0),
            0,
          ),
          elapsedMs,
          estimatedRemainingMs: processed
            ? Math.max(0, Math.round((elapsedMs / processed) * (event.total - processed)))
            : null,
          movies: values,
          startedAt: new Date(startedAt).toISOString(),
        };
        if (linkedJobId)
          await prisma.job.update({
            where: { id: linkedJobId },
            data: { result: snapshot as never },
          });
      },
    );

    return { ...snapshot, elapsedMs: Date.now() - startedAt };
  },
  false,
  env.ETL_WORKER_CONCURRENCY,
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
  const summary = await LlmChatService.chat([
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
logger.info({ queues: Object.values(QUEUES) }, 'Workers running');

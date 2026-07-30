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
import {
  IngestionJobService,
  KnowledgeBaseArchiveService,
  KnowledgeBaseTransferService,
} from '@/services/admin';

class WorkerShutdownInterruption extends Error {}

await LocalEmbeddingService.validateConfiguration();
await connectDatabase();
await redis.ping();
const workers: Worker[] = [];
let shuttingDown = false;
const isPaused = (id: string) =>
  redis.get(`job-control:${id}`).then((value) => value === 'paused');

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
  async ({ type, input, ingestionJobId, dbJobId }, job) => {
    let lastLoggedPercent = -1;
    const linkedJobId =
      typeof ingestionJobId === 'string'
        ? ingestionJobId
        : typeof dbJobId === 'string'
          ? dbJobId
          : undefined;
    const startedAt = Date.now();
    const movies = new Map<number, IngestionEvent>();
    let currentStage: string | undefined;
    let currentDocument: string | undefined;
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
    if (!linkedJobId)
      throw new BadRequestException('ETL job is missing its ingestion record');
    await IngestionJobService.markRunning(linkedJobId);

    const checkpoint = async () => {
      while (true) {
        const state = await IngestionJobService.runtimeState(linkedJobId);
        if (state.cancelRequested) return 'cancel' as const;
        if (shuttingDown) return 'shutdown' as const;
        if (!state.paused) return 'continue' as const;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    };

    try {
      const run = await EtlService.ingest(
        String(type),
        input,
        async (processed, total) => {
          const progress = total ? (processed / total) * 100 : 0;
          await job.updateProgress(Number(progress.toFixed(2)));
          const wholePercent = Math.floor(progress);
          if (wholePercent <= lastLoggedPercent && processed !== total) return;
          lastLoggedPercent = wholePercent;
          const message = `Indexed ${processed.toLocaleString()} / ${total.toLocaleString()} documents (${progress.toFixed(1)}%)`;
          await job.log(`${new Date().toISOString()}  ${message}`);
          await IngestionJobService.appendLog(linkedJobId, message, {
            ...(currentStage ? { stage: currentStage } : {}),
            ...(currentDocument ? { document: currentDocument } : {}),
          });
        },
        async (message) => {
          await job.log(`${new Date().toISOString()}  ${message}`);
          await IngestionJobService.appendLog(linkedJobId, message, {
            level: message.startsWith('Failed') ? 'ERROR' : 'INFO',
            ...(currentStage ? { stage: currentStage } : {}),
            ...(currentDocument ? { document: currentDocument } : {}),
          });
        },
        async (event) => {
          currentStage = event.stage;
          currentDocument = `${event.movie} (${event.year})`;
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
            currentMovie: currentDocument,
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
              ? Math.max(
                  0,
                  Math.round((elapsedMs / processed) * (event.total - processed)),
                )
              : null,
            movies: values,
            startedAt: new Date(startedAt).toISOString(),
          };
          await prisma.ingestionJob.update({
            where: { id: linkedJobId },
            data: {
              totalDocuments: event.total,
              processedDocuments: processed,
              failedDocuments: failed,
              skippedDocuments: skipped,
              currentDocument,
              currentStage: event.stage,
              result: snapshot as never,
            },
          });
        },
        checkpoint,
      );

      const result = { ...snapshot, elapsedMs: Date.now() - startedAt };
      if (run.interrupted) {
        await IngestionJobService.markInterrupted(linkedJobId);
        throw new WorkerShutdownInterruption(
          'Worker shutdown interrupted ingestion at a document boundary',
        );
      }

      if (run.cancelled) {
        await IngestionJobService.markCancelled(linkedJobId);

        return { ...result, cancelled: true };
      }

      if (!(await IngestionJobService.markCompleted(linkedJobId, result))) {
        await IngestionJobService.markCancelled(linkedJobId);

        return { ...result, cancelled: true };
      }

      return result;
    } catch (error) {
      if (error instanceof WorkerShutdownInterruption) throw error;
      await IngestionJobService.markFailed(linkedJobId, error);
      throw error;
    }
  },
  false,
  env.ETL_WORKER_CONCURRENCY,
);
work(
  QUEUES.knowledgeTransfer,
  async ({ transferJobId }) => {
    if (typeof transferJobId !== 'string')
      throw new BadRequestException('Knowledge-base transfer job ID is required');
    const record = await KnowledgeBaseTransferService.runtimeRecord(transferJobId);
    if (record.type === 'EXPORT') await KnowledgeBaseArchiveService.export(transferJobId);
    else await KnowledgeBaseArchiveService.import(transferJobId);

    return { transferJobId };
  },
  false,
  1,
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

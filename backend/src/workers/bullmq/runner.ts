import { DelayedError, UnrecoverableError, Worker, type Job as BullJob } from 'bullmq';
import { prisma, connectDatabase, disconnectDatabase } from '@/config';
import { bullConnection, redis } from '@/config';
import { env } from '@/config/env.js';
import { QUEUES } from '@/constants';
import { BadRequestException } from '@/exceptions';
import { logger } from '@/logger';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';
import { EtlService } from '@/services/knowledge/embeddings';
import type { IngestionEvent } from '@/services/knowledge/wikipedia';
import { LLMFactory } from '@/gateways/llm';
import { queues } from '@/queues';
import {
  IngestionJobService,
  KnowledgeBaseArchiveService,
  KnowledgeBaseTransferService,
  terminateKnowledgeBaseTools,
} from '@/services/admin';

await connectDatabase();
await redis.ping();
const [startupIngestionReconciliation, startupTransferReconciliation] = await Promise.all(
  [
    IngestionJobService.reconcileActiveJobs(),
    KnowledgeBaseTransferService.reconcileActiveTransfers(),
  ],
);
logger.info(
  {
    ingestion: startupIngestionReconciliation,
    transfers: startupTransferReconciliation,
  },
  'Persistent jobs reconciled at worker startup',
);
await LocalEmbeddingService.validateConfiguration();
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
        if (error instanceof DelayedError) throw error;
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
  worker.on('error', (error) => {
    logger.error({ queue, error }, 'BullMQ worker error');
  });
  if (queue === QUEUES.knowledgeEtl)
    worker.on('stalled', (jobId) => {
      void queues.knowledgeEtl
        .getJob(jobId)
        .then(async (job) => {
          const ingestionJobId = (job?.data as { ingestionJobId?: unknown } | undefined)
            ?.ingestionJobId;
          if (typeof ingestionJobId === 'string')
            await IngestionJobService.markStalled(ingestionJobId);
        })
        .catch((error) =>
          logger.error({ queue, jobId, error }, 'Failed to reconcile stalled job'),
        );
    });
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
    let imported = 0;
    let failed = 0;
    let skipped = 0;
    let totalChunks = 0;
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
    if (!(await IngestionJobService.markRunning(linkedJobId))) {
      const state = await IngestionJobService.runtimeState(linkedJobId);
      if (['PENDING', 'RUNNING', 'PAUSED'].includes(state.status)) {
        await job.moveToDelayed(Date.now() + 1_000, job.token);
        throw new DelayedError();
      }

      return { cancelled: true, reason: 'Ingestion record is already terminal' };
    }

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
          const previous = movies.get(event.index);
          if (previous?.stage === 'completed') {
            imported -= 1;
            totalChunks -= previous.chunks ?? 0;
          } else if (previous?.stage === 'failed') failed -= 1;
          else if (previous?.stage === 'skipped') skipped -= 1;
          if (event.stage === 'completed') {
            imported += 1;
            totalChunks += event.chunks ?? 0;
          } else if (event.stage === 'failed') failed += 1;
          else if (event.stage === 'skipped') skipped += 1;
          movies.set(event.index, event);
          if (movies.size > 500) {
            const oldestIndex = movies.keys().next().value;
            if (oldestIndex !== undefined) movies.delete(oldestIndex);
          }
          const values = [...movies.values()];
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
            totalChunks,
            totalEmbeddings: totalChunks,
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
        await job.moveToDelayed(Date.now() + 1_000, job.token);
        throw new DelayedError();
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
      if (error instanceof DelayedError) throw error;
      if (!(await IngestionJobService.markFailed(linkedJobId, error)))
        await IngestionJobService.markCancelled(linkedJobId);
      throw error;
    }
  },
  false,
  env.ETL_WORKER_CONCURRENCY,
);
work(
  QUEUES.knowledgeTransfer,
  async ({ transferJobId }, job) => {
    if (typeof transferJobId !== 'string')
      throw new BadRequestException('Knowledge-base transfer job ID is required');
    const record = await KnowledgeBaseTransferService.runtimeRecord(transferJobId);
    const executed =
      record.type === 'EXPORT'
        ? await KnowledgeBaseArchiveService.export(transferJobId)
        : await KnowledgeBaseArchiveService.import(transferJobId);
    if (!executed) {
      const current = await KnowledgeBaseTransferService.runtimeRecord(transferJobId);
      if (current.status === 'PENDING' || current.status === 'RUNNING') {
        await job.moveToDelayed(Date.now() + 1_000, job.token);
        throw new DelayedError();
      }
    }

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
  const summary = await LLMFactory.getAnswerGateway().chat({
    messages: [
      {
        role: 'system',
        content: 'Summarize this movie conversation faithfully in under 300 words.',
      },
      {
        role: 'user',
        content: conversation.messages.map((m) => `${m.role}: ${m.content}`).join('\n'),
      },
    ],
    temperature: 0.2,
  });
  await prisma.conversation.update({ where: { id: conversation.id }, data: { summary } });

  return { summary };
});
let reconciliationRunning = false;
const reconcilePersistentJobs = async (): Promise<void> => {
  if (reconciliationRunning) return;
  reconciliationRunning = true;
  try {
    const lease = await redis.set(
      'moviechat:job-reconciliation-lease',
      String(process.pid),
      'PX',
      env.ETL_RECONCILE_INTERVAL_MS,
      'NX',
    );
    if (lease !== 'OK') return;
    const staleBefore = new Date(Date.now() - env.ETL_STALE_JOB_TIMEOUT_MS);
    const [ingestion, transfers] = await Promise.all([
      IngestionJobService.reconcileActiveJobs({ staleBefore }),
      KnowledgeBaseTransferService.reconcileActiveTransfers({ staleBefore }),
    ]);
    if (
      ingestion.checked ||
      ingestion.orphanedBullJobs ||
      transfers.checked ||
      transfers.orphanedBullJobs
    )
      logger.info({ ingestion, transfers }, 'Stale persistent jobs reconciled');
  } finally {
    reconciliationRunning = false;
  }
};
const reconciliationTimer = setInterval(() => {
  void reconcilePersistentJobs().catch((error) =>
    logger.error({ error }, 'Persistent job reconciliation failed'),
  );
}, env.ETL_RECONCILE_INTERVAL_MS);
reconciliationTimer.unref();
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(reconciliationTimer);
  logger.info({ signal }, 'Worker shutdown started');
  try {
    terminateKnowledgeBaseTools();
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

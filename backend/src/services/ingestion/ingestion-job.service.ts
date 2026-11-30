import type {
  IngestionJob,
  IngestionJobLog,
  IngestionJobStatus,
  IngestionLogLevel,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/config';
import {
  BadRequestException,
  ConflictException,
  ManifestValidationError,
  NotFoundException,
} from '@/config/errors';
import { logger } from '@/config/logger';
import { EtlService } from '@/services/knowledge/embeddings';
import {
  decodeUtf8Csv,
  type IngestionEvent,
  WikipediaService,
} from '@/services/knowledge/wikipedia';

const ACTIVE_STATUSES: IngestionJobStatus[] = ['PENDING', 'RUNNING', 'PAUSED'];
const TERMINAL_STATUSES: IngestionJobStatus[] = ['COMPLETED', 'FAILED', 'CANCELLED'];

type JobWithLogs = IngestionJob & { logs?: IngestionJobLog[] };
/** Which CSV columns hold the title, year and IMDb ID. */
export type CsvMapping = Readonly<{ title?: string; year?: string; imdbId?: string }>;
/** An uploaded CSV file (no HTTP framework types: routing is rebuilt separately). */
export type CsvUpload = Readonly<{ originalname: string; size: number; buffer: Buffer }>;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unknown error';

const isUniqueConstraint = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 'P2002';

const isRecordNotFound = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 'P2025';

/**
 * Wikipedia ingestion jobs: a CSV of movies is fetched, chunked, embedded and
 * stored. Jobs run in the API process on the same database; the record holds
 * status, progress and logs, and pause / cancel are flags the run checks
 * between documents. Only one ingestion can be active at a time.
 */
export class IngestionJobService {
  /** Jobs running in this process; an active record not in here was cut off by a restart. */
  private static readonly running = new Set<string>();

  private static present(job: JobWithLogs) {
    const now = Date.now();
    const startedAtMs = job.startedAt?.getTime();
    const finishedAtMs = job.finishedAt?.getTime();
    const elapsedTimeMs = startedAtMs
      ? Math.max(0, (finishedAtMs ?? now) - startedAtMs)
      : 0;
    const remaining = Math.max(0, job.totalDocuments - job.processedDocuments);
    const etaMs =
      job.processedDocuments > 0 && ACTIVE_STATUSES.includes(job.status)
        ? Math.round((elapsedTimeMs / job.processedDocuments) * remaining)
        : null;
    const percentage = job.totalDocuments
      ? Number(((job.processedDocuments / job.totalDocuments) * 100).toFixed(2))
      : 0;

    return {
      id: job.id,
      status: job.status,
      totalDocuments: job.totalDocuments,
      processedDocuments: job.processedDocuments,
      failedDocuments: job.failedDocuments,
      skippedDocuments: job.skippedDocuments,
      currentDocument: job.currentDocument,
      currentStage: job.currentStage,
      percentage,
      elapsedTimeMs,
      etaMs,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      cancelRequested: job.cancelRequested,
      paused: job.paused,
      error: job.error,
      payload: job.payload,
      result: job.result,
      createdBy: job.createdById,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      ...(job.logs
        ? {
            logs: job.logs.map((entry) => ({
              id: entry.id,
              level: entry.level,
              stage: entry.stage,
              document: entry.document,
              message: entry.message,
              createdAt: entry.createdAt,
            })),
          }
        : {}),
    };
  }

  static async list(page = 1, limit = 100) {
    const [items, total] = await Promise.all([
      prisma.ingestionJob.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.ingestionJob.count(),
    ]);

    return { items: items.map((job) => IngestionJobService.present(job)), total };
  }

  static async get(id: string, includeLogs = true) {
    const job = await prisma.ingestionJob.findUnique({
      where: { id },
      ...(includeLogs
        ? {
            include: {
              logs: {
                orderBy: { createdAt: 'desc' as const },
                take: 500,
              },
            },
          }
        : {}),
    });
    if (!job) throw new NotFoundException('Ingestion job not found');
    if ('logs' in job && Array.isArray(job.logs)) job.logs.reverse();

    return IngestionJobService.present(job);
  }

  static async start(file: CsvUpload, mapping: CsvMapping, createdById: string) {
    let csv: string;
    try {
      csv = decodeUtf8Csv(file.buffer);
    } catch (error) {
      if (error instanceof ManifestValidationError)
        throw new BadRequestException(error.message, {
          diagnostics: error.diagnostics,
        });
      throw error;
    }
    const movies = WikipediaService.parseManifest(csv, mapping);
    await IngestionJobService.reconcileActiveJobs();
    const id = randomUUID();
    let record: IngestionJob;
    try {
      record = await prisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('moviechat:knowledge-write'))`;
        const activeImport = await transaction.knowledgeBaseTransferJob.findFirst({
          where: {
            type: 'IMPORT',
            status: { in: ['PENDING', 'RUNNING'] },
          },
          select: { id: true },
        });
        if (activeImport)
          throw new ConflictException(
            'Wait for the active knowledge-base import to finish before starting ingestion',
          );

        return transaction.ingestionJob.create({
          data: {
            id,
            totalDocuments: movies.length,
            currentStage: 'queued',
            createdById,
            payload: {
              fileName: file.originalname,
              size: file.size,
              mapping,
            },
            logs: {
              create: {
                stage: 'queued',
                message: `Queued ${movies.length.toLocaleString()} documents for ingestion.`,
              },
            },
          },
        });
      });
    } catch (error) {
      if (isUniqueConstraint(error))
        throw new ConflictException('Another ingestion job is already active');
      throw error;
    }

    IngestionJobService.running.add(record.id);
    void IngestionJobService.run(record.id, { csv, fileName: file.originalname, mapping })
      .catch((error: unknown) =>
        logger.error({ error, ingestionJobId: record.id }, 'Ingestion run failed'),
      )
      .finally(() => IngestionJobService.running.delete(record.id));

    return IngestionJobService.present(record);
  }

  static async pause(id: string) {
    const job = await prisma.ingestionJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Ingestion job not found');
    if (job.status === 'PAUSED' && job.paused) return IngestionJobService.present(job);
    if (job.status !== 'RUNNING')
      throw new BadRequestException('Only a running ingestion can be paused');
    if (job.cancelRequested)
      throw new BadRequestException('A cancelled ingestion cannot be paused');

    try {
      const updated = await prisma.ingestionJob.update({
        where: { id, status: 'RUNNING', cancelRequested: false },
        data: {
          paused: true,
          status: 'PAUSED',
          logs: {
            create: {
              stage: 'pause_requested',
              message:
                'Pause requested. The worker will pause after the current document.',
            },
          },
        },
      });

      return IngestionJobService.present(updated);
    } catch (error) {
      if (!isRecordNotFound(error)) throw error;
      const latest = await prisma.ingestionJob.findUnique({ where: { id } });
      if (!latest) throw new NotFoundException('Ingestion job not found');
      if (latest.status === 'PAUSED' && latest.paused)
        return IngestionJobService.present(latest);
      throw new BadRequestException('Only a running ingestion can be paused');
    }
  }

  static async resume(id: string) {
    const job = await prisma.ingestionJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Ingestion job not found');
    if (job.status === 'RUNNING' && !job.paused) return IngestionJobService.present(job);
    if (job.status !== 'PAUSED' || !job.paused)
      throw new BadRequestException('Only a paused ingestion can be resumed');
    if (job.cancelRequested)
      throw new BadRequestException('A cancelled ingestion cannot be resumed');

    try {
      const updated = await prisma.ingestionJob.update({
        where: {
          id,
          status: 'PAUSED',
          paused: true,
          cancelRequested: false,
        },
        data: {
          paused: false,
          status: 'RUNNING',
          currentStage: 'resuming',
          logs: {
            create: {
              stage: 'resuming',
              message: 'Ingestion resumed.',
            },
          },
        },
      });

      return IngestionJobService.present(updated);
    } catch (error) {
      if (!isRecordNotFound(error)) throw error;
      const latest = await prisma.ingestionJob.findUnique({ where: { id } });
      if (!latest) throw new NotFoundException('Ingestion job not found');
      if (latest.status === 'RUNNING' && !latest.paused)
        return IngestionJobService.present(latest);
      throw new BadRequestException('Only a paused ingestion can be resumed');
    }
  }

  static async cancel(id: string) {
    const job = await prisma.ingestionJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Ingestion job not found');
    if (TERMINAL_STATUSES.includes(job.status)) return IngestionJobService.present(job);
    if (job.cancelRequested) {
      await IngestionJobService.cancelIfNotRunning(id);

      return IngestionJobService.get(id, false);
    }

    try {
      const updated = await prisma.ingestionJob.update({
        where: {
          id,
          status: { in: ACTIVE_STATUSES },
          cancelRequested: false,
        },
        data: {
          cancelRequested: true,
          paused: false,
          status: 'RUNNING',
          currentStage: 'cancellation_requested',
          logs: {
            create: {
              level: 'WARN',
              stage: 'cancellation_requested',
              message:
                'Cancellation requested. The current document will finish before the job stops.',
            },
          },
        },
      });

      await IngestionJobService.cancelIfNotRunning(updated.id);

      return IngestionJobService.get(id, false);
    } catch (error) {
      if (!isRecordNotFound(error)) throw error;
      const latest = await prisma.ingestionJob.findUnique({ where: { id } });
      if (!latest) throw new NotFoundException('Ingestion job not found');
      if (latest.cancelRequested) {
        await IngestionJobService.cancelIfNotRunning(latest.id);

        return IngestionJobService.get(id, false);
      }
      if (TERMINAL_STATUSES.includes(latest.status))
        return IngestionJobService.present(latest);
      throw new BadRequestException('The ingestion cannot be cancelled');
    }
  }

  static async delete(id: string) {
    const job = await prisma.ingestionJob.findUnique({ where: { id } });
    if (!job) return { id, deleted: true };
    if (!TERMINAL_STATUSES.includes(job.status))
      throw new BadRequestException(
        'Only completed, failed, or cancelled ingestion jobs can be deleted',
      );
    if (IngestionJobService.running.has(id))
      throw new BadRequestException('An active ingestion job cannot be deleted');
    await prisma.ingestionJob.delete({ where: { id } });

    return { id, deleted: true };
  }

  static async appendLog(
    jobId: string,
    message: string,
    options: {
      level?: IngestionLogLevel;
      stage?: string;
      document?: string;
    } = {},
  ): Promise<void> {
    await prisma.ingestionJobLog.create({
      data: {
        jobId,
        message,
        level: options.level ?? 'INFO',
        ...(options.stage ? { stage: options.stage } : {}),
        ...(options.document ? { document: options.document } : {}),
      },
    });
  }

  static async runtimeState(id: string) {
    const job = await prisma.ingestionJob.findUnique({
      where: { id },
      select: {
        status: true,
        paused: true,
        cancelRequested: true,
        processedDocuments: true,
      },
    });
    if (!job) throw new NotFoundException('Ingestion job not found');

    return job;
  }

  static async markRunning(id: string): Promise<boolean> {
    try {
      await prisma.ingestionJob.update({
        where: {
          id,
          status: 'PENDING',
          paused: false,
          cancelRequested: false,
        },
        data: {
          status: 'RUNNING',
          startedAt: new Date(),
          finishedAt: null,
          error: null,
          currentStage: 'starting',
          logs: {
            create: { stage: 'starting', message: 'Ingestion worker started.' },
          },
        },
      });

      return true;
    } catch (error) {
      if (!isRecordNotFound(error)) throw error;
    }

    return false;
  }

  static async markCancelled(id: string): Promise<void> {
    try {
      await prisma.ingestionJob.update({
        where: { id, status: { in: ACTIVE_STATUSES } },
        data: {
          status: 'CANCELLED',
          cancelRequested: false,
          paused: false,
          currentDocument: null,
          currentStage: null,
          finishedAt: new Date(),
          logs: {
            create: {
              level: 'WARN',
              stage: 'cancelled',
              message: 'Ingestion cancelled gracefully.',
            },
          },
        },
      });
    } catch (error) {
      if (!isRecordNotFound(error)) throw error;
    }
  }

  static async markCompleted(
    id: string,
    result: Prisma.InputJsonValue,
  ): Promise<boolean> {
    try {
      await prisma.ingestionJob.update({
        where: {
          id,
          status: { in: ACTIVE_STATUSES },
          cancelRequested: false,
        },
        data: {
          status: 'COMPLETED',
          cancelRequested: false,
          paused: false,
          currentDocument: null,
          currentStage: null,
          finishedAt: new Date(),
          result,
          logs: {
            create: {
              stage: 'completed',
              message: 'Ingestion completed successfully.',
            },
          },
        },
      });

      return true;
    } catch (error) {
      if (isRecordNotFound(error)) return false;
      throw error;
    }
  }

  static async markFailed(id: string, error: unknown): Promise<boolean> {
    const message = errorMessage(error);
    try {
      await prisma.ingestionJob.update({
        where: {
          id,
          status: { in: ACTIVE_STATUSES },
          cancelRequested: false,
        },
        data: {
          status: 'FAILED',
          cancelRequested: false,
          paused: false,
          currentDocument: null,
          currentStage: null,
          finishedAt: new Date(),
          error: message,
          logs: {
            create: {
              level: 'ERROR',
              stage: 'failed',
              message,
            },
          },
        },
      });

      return true;
    } catch (failure) {
      if (isRecordNotFound(failure)) return false;
      throw failure;
    }
  }

  /** Marks active jobs that no longer run in this process (cut off by a restart) as failed. */
  static async reconcileActiveJobs() {
    const jobs = await prisma.ingestionJob.findMany({
      where: { status: { in: ACTIVE_STATUSES } },
      select: { id: true, cancelRequested: true },
    });
    const orphaned = jobs.filter(({ id }) => !IngestionJobService.running.has(id));
    for (const job of orphaned)
      if (job.cancelRequested) await IngestionJobService.markCancelled(job.id);
      else if (
        !(await IngestionJobService.markFailed(
          job.id,
          'The ingestion was interrupted by a restart; start it again.',
        ))
      )
        await IngestionJobService.markCancelled(job.id);

    return { checked: jobs.length, recovered: orphaned.length };
  }

  /** A cancel request for a job that isn't running here takes effect at once. */
  private static async cancelIfNotRunning(id: string): Promise<void> {
    if (!IngestionJobService.running.has(id)) await IngestionJobService.markCancelled(id);
  }

  /**
   * Runs one ingestion: fetch, chunk, embed and store each movie, keeping the
   * record's progress, snapshot and logs current. Pause and cancel are read
   * from the record between documents.
   */
  private static async run(
    id: string,
    input: Readonly<{ csv: string; fileName: string; mapping: CsvMapping }>,
  ): Promise<void> {
    if (!(await IngestionJobService.markRunning(id))) return;
    const startedAt = Date.now();
    const movies = new Map<number, IngestionEvent>();
    let lastLoggedPercent = -1;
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
    const where = () => ({
      ...(currentStage ? { stage: currentStage } : {}),
      ...(currentDocument ? { document: currentDocument } : {}),
    });
    const checkpoint = async () => {
      while (true) {
        const state = await IngestionJobService.runtimeState(id);
        if (state.cancelRequested) return 'cancel' as const;
        if (!state.paused) return 'continue' as const;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    };

    try {
      const run = await EtlService.ingest(
        'csv',
        input,
        async (processed, total) => {
          const progress = total ? (processed / total) * 100 : 0;
          const wholePercent = Math.floor(progress);
          if (wholePercent <= lastLoggedPercent && processed !== total) return;
          lastLoggedPercent = wholePercent;
          await IngestionJobService.appendLog(
            id,
            `Indexed ${processed.toLocaleString()} / ${total.toLocaleString()} documents (${progress.toFixed(1)}%)`,
            where(),
          );
        },
        async (message) => {
          await IngestionJobService.appendLog(id, message, {
            level: message.startsWith('Failed') ? 'ERROR' : 'INFO',
            ...where(),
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
            movies: [...movies.values()],
            startedAt: new Date(startedAt).toISOString(),
          };
          await prisma.ingestionJob.update({
            where: { id },
            data: {
              totalDocuments: event.total,
              processedDocuments: processed,
              failedDocuments: failed,
              skippedDocuments: skipped,
              currentDocument,
              currentStage: event.stage,
              result: snapshot as Prisma.InputJsonValue,
            },
          });
        },
        checkpoint,
      );

      const result = { ...snapshot, elapsedMs: Date.now() - startedAt };
      if (run.cancelled || !(await IngestionJobService.markCompleted(id, result)))
        await IngestionJobService.markCancelled(id);
    } catch (error) {
      if (!(await IngestionJobService.markFailed(id, error)))
        await IngestionJobService.markCancelled(id);
      throw error;
    }
  }
}

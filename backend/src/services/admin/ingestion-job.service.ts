import type {
  IngestionJob,
  IngestionJobLog,
  IngestionJobStatus,
  IngestionLogLevel,
  Prisma,
} from '@prisma/client';
import { decodeUtf8Csv, ManifestValidationError } from '@moviechat/csv-manifest';
import { prisma } from '@/config';
import type { CsvMappingDto } from '@/dto/admin';
import { BadRequestException, ConflictException, NotFoundException } from '@/exceptions';
import { queues } from '@/queues';
import { CsvIngestionService } from '@/services/wikipedia';

const ACTIVE_STATUSES: IngestionJobStatus[] = ['PENDING', 'RUNNING', 'PAUSED'];
const TERMINAL_STATUSES: IngestionJobStatus[] = ['COMPLETED', 'FAILED', 'CANCELLED'];

type JobWithLogs = IngestionJob & { logs?: IngestionJobLog[] };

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

export class IngestionJobService {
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

  static async start(
    file: Express.Multer.File,
    mapping: CsvMappingDto,
    createdById: string,
  ) {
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
    const movies = CsvIngestionService.parse(csv, mapping);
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

    try {
      const queued = await queues.knowledgeEtl.add('csv-import', {
        ingestionJobId: record.id,
        type: 'csv',
        input: {
          csv,
          fileName: file.originalname,
          mapping,
        },
      });
      if (!queued.id) throw new Error('BullMQ did not return a job ID');
      const updated = await prisma.ingestionJob.update({
        where: { id: record.id },
        data: { bullJobId: queued.id },
      });

      return IngestionJobService.present(updated);
    } catch (error) {
      const message = errorMessage(error);
      await prisma.ingestionJob.update({
        where: { id: record.id },
        data: {
          status: 'FAILED',
          error: message,
          finishedAt: new Date(),
          currentStage: 'queue_failed',
          logs: {
            create: { level: 'ERROR', stage: 'queue_failed', message },
          },
        },
      });
      throw error;
    }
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
    if (job.cancelRequested) return IngestionJobService.present(job);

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

      return IngestionJobService.present(updated);
    } catch (error) {
      if (!isRecordNotFound(error)) throw error;
      const latest = await prisma.ingestionJob.findUnique({ where: { id } });
      if (!latest) throw new NotFoundException('Ingestion job not found');
      if (latest.cancelRequested || TERMINAL_STATUSES.includes(latest.status))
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
    if (job.bullJobId) {
      const bullJob = await queues.knowledgeEtl.getJob(job.bullJobId);
      if (bullJob) {
        const state = await bullJob.getState();
        if (state === 'active')
          throw new BadRequestException('An active ingestion job cannot be deleted');
        await bullJob.remove();
      }
    }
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

  static async markRunning(id: string): Promise<void> {
    await prisma.ingestionJob.update({
      where: { id },
      data: {
        status: 'RUNNING',
        paused: false,
        startedAt: new Date(),
        finishedAt: null,
        error: null,
        currentStage: 'starting',
        logs: {
          create: { stage: 'starting', message: 'Ingestion worker started.' },
        },
      },
    });
  }

  static async markCancelled(id: string): Promise<void> {
    await prisma.ingestionJob.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        paused: false,
        currentDocument: null,
        currentStage: 'cancelled',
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
  }

  static async markCompleted(
    id: string,
    result: Prisma.InputJsonValue,
  ): Promise<boolean> {
    try {
      await prisma.ingestionJob.update({
        where: { id, cancelRequested: false },
        data: {
          status: 'COMPLETED',
          currentDocument: null,
          currentStage: 'completed',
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

  static async markInterrupted(id: string): Promise<void> {
    await prisma.ingestionJob.update({
      where: { id },
      data: {
        status: 'PENDING',
        paused: false,
        currentDocument: null,
        currentStage: 'waiting_for_worker',
        logs: {
          create: {
            level: 'WARN',
            stage: 'worker_shutdown',
            message:
              'Worker shutdown requested. The job will resume on an available worker.',
          },
        },
      },
    });
  }

  static async markFailed(id: string, error: unknown): Promise<void> {
    const message = errorMessage(error);
    await prisma.ingestionJob.update({
      where: { id },
      data: {
        status: 'FAILED',
        paused: false,
        currentDocument: null,
        currentStage: 'failed',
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
  }
}

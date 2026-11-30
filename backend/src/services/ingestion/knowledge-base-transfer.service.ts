import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import type { KnowledgeBaseImportMode } from '@prisma/client';
import { prisma } from '@/config';
import { env } from '@/config/env.js';
import { BadRequestException, ConflictException, NotFoundException } from '@/config/errors';
import { logger } from '@/config/logger';
import { IngestionJobService } from './ingestion-job.service.js';
import { KnowledgeBaseArchiveService } from './knowledge-base-archive.service.js';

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

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Unknown knowledge-base transfer error';
const ACTIVE_TRANSFER_STATUSES = ['PENDING', 'RUNNING'] as const;

/**
 * Knowledge-base export and import (Postgres archive). Transfers run in the
 * API process, one at a time (the database allows a single active transfer).
 */
export class KnowledgeBaseTransferService {
  /** Transfers running in this process; an active record not in here was cut off by a restart. */
  private static readonly running = new Set<string>();

  static storageRoot(): string {
    return path.resolve(env.KB_TRANSFER_STORAGE_PATH);
  }

  static async ensureStorage(): Promise<void> {
    const mode = env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS ? 0o777 : 0o750;
    await fs.mkdir(KnowledgeBaseTransferService.storageRoot(), {
      recursive: true,
      mode,
    });
    if (env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS)
      await fs.chmod(KnowledgeBaseTransferService.storageRoot(), mode);
  }

  private static archivePath(id: string, kind: 'export' | 'import'): string {
    return path.join(KnowledgeBaseTransferService.storageRoot(), `${id}.${kind}.dump`);
  }

  private static present(job: {
    id: string;
    type: 'EXPORT' | 'IMPORT';
    mode: KnowledgeBaseImportMode | null;
    status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
    progress: number;
    currentStage: string | null;
    fileName: string;
    fileSize: bigint | null;
    checksum: string | null;
    error: string | null;
    startedAt: Date | null;
    finishedAt: Date | null;
    createdById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: job.id,
      type: job.type,
      mode: job.mode,
      status: job.status,
      progress: job.progress,
      currentStage: job.currentStage,
      fileName: job.fileName,
      fileSize: job.fileSize === null ? null : Number(job.fileSize),
      checksum: job.checksum,
      error: job.error,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      createdBy: job.createdById,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      downloadAvailable: job.type === 'EXPORT' && job.status === 'COMPLETED',
    };
  }

  static async list() {
    const jobs = await prisma.knowledgeBaseTransferJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return jobs.map((job) => KnowledgeBaseTransferService.present(job));
  }

  static async get(id: string) {
    const job = await prisma.knowledgeBaseTransferJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Knowledge-base transfer not found');

    return KnowledgeBaseTransferService.present(job);
  }

  static async delete(id: string) {
    const job = await prisma.knowledgeBaseTransferJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Knowledge-base transfer not found');
    if (job.status === 'PENDING' || job.status === 'RUNNING')
      throw new ConflictException('An active knowledge-base transfer cannot be deleted');

    const resolved = path.resolve(job.archivePath);
    const root = `${KnowledgeBaseTransferService.storageRoot()}${path.sep}`;
    await prisma.knowledgeBaseTransferJob.delete({ where: { id } });
    if (resolved.startsWith(root))
      await fs.rm(resolved, { force: true }).catch(() => undefined);

    return { id, deleted: true as const };
  }

  static async startExport(createdById: string) {
    await KnowledgeBaseTransferService.ensureStorage();
    const id = randomUUID();
    const timestamp = new Date().toISOString().replaceAll(':', '-');
    const fileName = `moviechat-knowledge-base-${timestamp}.dump`;
    const archivePath = KnowledgeBaseTransferService.archivePath(id, 'export');

    try {
      const job = await prisma.knowledgeBaseTransferJob.create({
        data: {
          id,
          type: 'EXPORT',
          fileName,
          archivePath,
          currentStage: 'queued',
          createdById,
        },
      });
      KnowledgeBaseTransferService.launch(job.id, 'EXPORT');

      return KnowledgeBaseTransferService.present(job);
    } catch (error) {
      if (isUniqueConstraint(error))
        throw new ConflictException('Another knowledge-base transfer is already active');
      throw error;
    }
  }

  static async startImport(
    temporaryPath: string,
    originalName: string,
    mode: KnowledgeBaseImportMode,
    createdById: string,
  ) {
    const id = randomUUID();
    const archivePath = KnowledgeBaseTransferService.archivePath(id, 'import');
    const safeOriginalName = path.basename(originalName).slice(0, 255);
    let recordCreated = false;

    try {
      await IngestionJobService.reconcileActiveJobs();
      await KnowledgeBaseTransferService.ensureStorage();
      await fs.rename(temporaryPath, archivePath);
      const stats = await fs.stat(archivePath);
      const job = await prisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('moviechat:knowledge-write'))`;
        const ingestion = await transaction.ingestionJob.findFirst({
          where: { status: { in: ['PENDING', 'RUNNING', 'PAUSED'] } },
          select: { id: true },
        });
        if (ingestion)
          throw new ConflictException(
            'Pause, cancel, or finish the active ingestion before importing a knowledge base',
          );

        return transaction.knowledgeBaseTransferJob.create({
          data: {
            id,
            type: 'IMPORT',
            mode,
            fileName: safeOriginalName,
            archivePath,
            fileSize: stats.size,
            currentStage: 'queued',
            createdById,
          },
        });
      });
      recordCreated = true;
      KnowledgeBaseTransferService.launch(job.id, 'IMPORT');

      return KnowledgeBaseTransferService.present(job);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
      if (isUniqueConstraint(error)) {
        await fs.rm(archivePath, { force: true }).catch(() => undefined);
        throw new ConflictException('Another knowledge-base transfer is already active');
      }
      if (!recordCreated)
        await fs.rm(archivePath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  static async download(id: string) {
    const job = await prisma.knowledgeBaseTransferJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Knowledge-base export not found');
    if (job.type !== 'EXPORT' || job.status !== 'COMPLETED')
      throw new BadRequestException('The knowledge-base export is not ready to download');
    const resolved = path.resolve(job.archivePath);
    const root = `${KnowledgeBaseTransferService.storageRoot()}${path.sep}`;
    if (!resolved.startsWith(root))
      throw new BadRequestException('The stored export path is invalid');
    await fs.access(resolved);

    return { path: resolved, fileName: job.fileName };
  }

  static async runtimeRecord(id: string) {
    const job = await prisma.knowledgeBaseTransferJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Knowledge-base transfer not found');

    return job;
  }

  static async markRunning(id: string, stage: string): Promise<boolean> {
    try {
      await prisma.knowledgeBaseTransferJob.update({
        where: { id, status: 'PENDING' },
        data: {
          status: 'RUNNING',
          progress: 1,
          currentStage: stage,
          startedAt: new Date(),
          finishedAt: null,
          error: null,
        },
      });

      return true;
    } catch (error) {
      if (isRecordNotFound(error)) return false;
      throw error;
    }
  }

  static async progress(id: string, progress: number, stage: string): Promise<void> {
    await prisma.knowledgeBaseTransferJob.updateMany({
      where: { id, status: { in: [...ACTIVE_TRANSFER_STATUSES] } },
      data: {
        progress: Math.max(1, Math.min(99, Math.round(progress))),
        currentStage: stage,
      },
    });
  }

  static async markCompleted(
    id: string,
    details: { fileSize?: number; checksum?: string },
  ): Promise<boolean> {
    const updated = await prisma.knowledgeBaseTransferJob.updateMany({
      where: { id, status: { in: [...ACTIVE_TRANSFER_STATUSES] } },
      data: {
        status: 'COMPLETED',
        progress: 100,
        currentStage: 'completed',
        finishedAt: new Date(),
        ...(details.fileSize === undefined ? {} : { fileSize: details.fileSize }),
        ...(details.checksum === undefined ? {} : { checksum: details.checksum }),
      },
    });

    return updated.count === 1;
  }

  static async markFailed(id: string, error: unknown): Promise<void> {
    await prisma.knowledgeBaseTransferJob.updateMany({
      where: { id, status: { in: [...ACTIVE_TRANSFER_STATUSES] } },
      data: {
        status: 'FAILED',
        currentStage: 'failed',
        finishedAt: new Date(),
        error: messageOf(error).slice(0, 4000),
      },
    });
  }

  static async checksum(filePath: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);

    return hash.digest('hex');
  }

  /** Runs a transfer in the background; its record carries the status. */
  private static launch(id: string, type: 'EXPORT' | 'IMPORT'): void {
    KnowledgeBaseTransferService.running.add(id);
    void (
      type === 'EXPORT'
        ? KnowledgeBaseArchiveService.export(id)
        : KnowledgeBaseArchiveService.import(id)
    )
      .catch(async (error: unknown) => {
        logger.error({ error, transferJobId: id }, 'Knowledge-base transfer failed');
        await KnowledgeBaseTransferService.markFailed(id, error);
      })
      .finally(() => KnowledgeBaseTransferService.running.delete(id));
  }

  /** Marks active transfers that no longer run in this process (cut off by a restart) as failed. */
  static async reconcileActiveTransfers() {
    const records = await prisma.knowledgeBaseTransferJob.findMany({
      where: { status: { in: [...ACTIVE_TRANSFER_STATUSES] } },
      select: { id: true },
    });
    const orphaned = records.filter(
      ({ id }) => !KnowledgeBaseTransferService.running.has(id),
    );
    for (const { id } of orphaned)
      await KnowledgeBaseTransferService.markFailed(
        id,
        'The transfer was interrupted by a restart; start it again.',
      );

    return { checked: records.length, recovered: orphaned.length };
  }
}

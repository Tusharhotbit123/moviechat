import { prisma } from '@/config';
import type {
  CsvMappingDto,
  EnqueueJobDto,
  LiveSyncDto,
  SchedulerDto,
} from '@/dto/admin';
import { BadRequestException, NotFoundException } from '@/exceptions';
import { queues } from '@/queues';
import { IngestionJobService } from './ingestion-job.service.js';
import { KnowledgeBaseTransferService } from './knowledge-base-transfer.service.js';

export class AdminService {
  private static queueFor(name: string) {
    return Object.values(queues).find((candidate) => candidate.name === name);
  }

  static async enqueue(input: EnqueueJobDto) {
    const job = await queues[input.queue].add(input.name, input.payload);

    return { id: job.id, queue: input.queue };
  }

  static async overview() {
    const [documents, chunks, failed, ingestions] = await Promise.all([
      prisma.knowledgeDocument.count(),
      prisma.knowledgeChunk.count(),
      prisma.ingestionJob.count({ where: { status: 'FAILED' } }),
      IngestionJobService.list(1, 6),
    ]);

    return {
      documents,
      chunks,
      jobs: ingestions.total,
      failed,
      recent: ingestions.items,
    };
  }

  static async jobs(page: number, limit: number) {
    const [items, total] = await Promise.all([
      prisma.job.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.job.count(),
    ]);

    return { items, total };
  }

  static async documents(page: number, limit: number) {
    const [items, total] = await Promise.all([
      prisma.knowledgeDocument.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { _count: { select: { chunks: true } } },
      }),
      prisma.knowledgeDocument.count(),
    ]);

    return { items, total };
  }

  static async importCsv(
    file: Express.Multer.File,
    mapping: CsvMappingDto,
    createdById: string,
  ) {
    await KnowledgeBaseTransferService.reconcileActiveTransfers();

    return IngestionJobService.start(file, mapping, createdById);
  }

  static async liveSync(input: LiveSyncDto) {
    void input;
    throw new BadRequestException(
      'Live external-source synchronization is disabled; import a movie CSV instead',
    );
  }

  static async schedulers() {
    return Promise.resolve([]);
  }

  static async updateTmdbScheduler(input: SchedulerDto) {
    void input;
    throw new BadRequestException('External-source schedulers are disabled');
  }

  static async retryJob(id: string) {
    const record = await prisma.job.findUnique({ where: { id } });
    if (!record) throw new NotFoundException('Job not found');
    if (!record.bullJobId) throw new BadRequestException('Job has no BullMQ reference');

    const queue = AdminService.queueFor(record.queue);
    if (!queue) throw new BadRequestException(`Unsupported queue: ${record.queue}`);
    const bullJob = await queue.getJob(record.bullJobId);
    if (!bullJob)
      throw new NotFoundException('BullMQ job has expired and cannot be retried');
    if ((await bullJob.getState()) !== 'failed')
      throw new BadRequestException('Only failed jobs can be retried');

    await prisma.job.update({
      where: { id: record.id },
      data: { status: 'WAITING', error: null, completedAt: null },
    });
    await bullJob.retry();

    return { id: record.id, status: 'WAITING' as const };
  }

  static async jobLogs(id: string) {
    const ingestion = await prisma.ingestionJob.findUnique({
      where: { id },
      select: { id: true },
    });
    if (ingestion) {
      const detail = await IngestionJobService.get(id);

      return {
        logs:
          detail.logs?.map(
            (entry) =>
              `${entry.createdAt.toISOString()}  [${entry.level}] ${entry.message}`,
          ) ?? [],
        count: detail.logs?.length ?? 0,
        historyCount: 0,
        progress: detail.percentage,
      };
    }
    const record = await prisma.job.findUnique({ where: { id } });
    if (!record) throw new NotFoundException('Job not found');
    if (!record.bullJobId) return { logs: [], count: 0, progress: 0 };
    const queue = AdminService.queueFor(record.queue);
    if (!queue) throw new BadRequestException(`Unsupported queue: ${record.queue}`);
    const [result, job] = await Promise.all([
      queue.getJobLogs(record.bullJobId, 0, 499, true),
      queue.getJob(record.bullJobId),
    ]);
    const latestStart = result.logs.findLastIndex((line) =>
      line.includes(`Started ${record.name}`),
    );
    const currentLogs = latestStart >= 0 ? result.logs.slice(latestStart) : result.logs;

    return {
      logs: currentLogs,
      count: currentLogs.length,
      historyCount: result.logs.length - currentLogs.length,
      progress: typeof job?.progress === 'number' ? job.progress : 0,
    };
  }

  static async ingestionHistory() {
    return (await IngestionJobService.list(1, 100)).items;
  }

  static async cacheStatus() {
    const [articles, cachedPages, latest, lastIngestion] = await Promise.all([
      prisma.knowledgeDocument.count({ where: { sourceType: 'wikipedia' } }),
      prisma.mediaWikiApiCache.count({ where: { expiresAt: { gt: new Date() } } }),
      prisma.knowledgeDocument.findMany({
        where: { sourceType: 'wikipedia' },
        orderBy: { updatedAt: 'desc' },
        take: 50,
        select: { id: true, title: true, metadata: true, updatedAt: true },
      }),
      prisma.ingestionJob.findFirst({
        where: { status: 'COMPLETED' },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true },
      }),
    ]);

    return {
      articles,
      cachedPages,
      lastIngestionAt: lastIngestion?.finishedAt ?? null,
      revisions: latest.map((document) => {
        const metadata = document.metadata as Record<string, unknown>;

        return {
          id: document.id,
          title: document.title,
          revisionId: metadata.revisionId ?? null,
          pageId: metadata.pageId ?? null,
          updatedAt: document.updatedAt,
        };
      }),
    };
  }

  static async pauseJob(id: string) {
    return IngestionJobService.pause(id);
  }

  static async resumeJob(id: string) {
    return IngestionJobService.resume(id);
  }

  static async deleteJob(id: string) {
    const ingestion = await prisma.ingestionJob.findUnique({
      where: { id },
      select: { id: true },
    });
    if (ingestion) return IngestionJobService.delete(id);
    const record = await prisma.job.findUnique({ where: { id } });
    if (!record) throw new NotFoundException('Job not found');
    const queue = AdminService.queueFor(record.queue);
    if (record.bullJobId && queue) {
      const job = await queue.getJob(record.bullJobId);
      if (job) {
        const state = await job.getState();
        if (state === 'active')
          throw new BadRequestException('Active jobs cannot be deleted');
        await job.remove();
      }
    }
    await prisma.job.delete({ where: { id } });

    return { id, deleted: true };
  }
}

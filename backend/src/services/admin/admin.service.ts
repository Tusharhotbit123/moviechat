import { prisma, redis } from '@/config';
import type {
  CsvMappingDto,
  EnqueueJobDto,
  LiveSyncDto,
  SchedulerDto,
} from '@/dto/admin';
import {
  decodeUtf8Csv,
  ManifestValidationError,
} from '@moviechat/csv-manifest';
import { BadRequestException, NotFoundException } from '@/exceptions';
import { queues } from '@/queues';
import { CsvIngestionService } from '@/services/wikipedia';

export class AdminService {
  private static controlKey(id: string) {
    return `job-control:${id}`;
  }

  private static queueFor(name: string) {
    return Object.values(queues).find((candidate) => candidate.name === name);
  }

  static async enqueue(input: EnqueueJobDto) {
    const job = await queues[input.queue].add(input.name, input.payload);

    return { id: job.id, queue: input.queue };
  }

  static async overview() {
    const [documents, chunks, jobs, failed, recent] = await Promise.all([
      prisma.knowledgeDocument.count(),
      prisma.knowledgeChunk.count(),
      prisma.job.count(),
      prisma.job.count({ where: { status: 'FAILED' } }),
      prisma.job.findMany({ orderBy: { createdAt: 'desc' }, take: 6 }),
    ]);

    return { documents, chunks, jobs, failed, recent };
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

  static async importCsv(file: Express.Multer.File, mapping: CsvMappingDto) {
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
    const active = await prisma.job.findFirst({
      where: { queue: 'knowledge-etl', status: { in: ['WAITING', 'ACTIVE', 'PAUSED', 'DELAYED'] } },
      orderBy: { createdAt: 'desc' },
    });
    if (active)
      throw new BadRequestException(`Ingestion job ${active.id} is already ${active.status.toLowerCase()}`);
    const record = await prisma.job.create({
      data: {
        queue: 'knowledge-etl',
        name: 'csv-import',
        payload: { fileName: file.originalname, size: file.size, totalMovies: movies.length },
        result: { total: movies.length, completed: 0, imported: 0, failed: 0, skipped: 0, currentStage: 'queued', movies: [] },
      },
    });

    try {
      const queued = await queues.knowledgeEtl.add('csv-import', {
        dbJobId: record.id,
        type: 'csv',
        input: {
          csv,
          fileName: file.originalname,
          mapping,
        },
      });
      if (!queued.id) throw new Error('BullMQ did not return a job ID');
      await prisma.job.update({
        where: { id: record.id },
        data: { bullJobId: queued.id },
      });

      return { ...record, bullJobId: queued.id };
    } catch (error) {
      await prisma.job.update({
        where: { id: record.id },
        data: {
          status: 'FAILED',
          error: error instanceof Error ? error.message : 'Queue unavailable',
        },
      });
      throw error;
    }
  }

  static async liveSync(input: LiveSyncDto) {
    void input;
    throw new BadRequestException('Live external-source synchronization is disabled; import a movie CSV instead');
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
    return prisma.job.findMany({
      where: { queue: 'knowledge-etl' },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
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
      prisma.job.findFirst({
        where: { queue: 'knowledge-etl', status: 'COMPLETED' },
        orderBy: { completedAt: 'desc' },
        select: { completedAt: true },
      }),
    ]);

    return {
      articles,
      cachedPages,
      lastIngestionAt: lastIngestion?.completedAt ?? null,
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
    const record = await prisma.job.findUnique({ where: { id } });
    if (!record) throw new NotFoundException('Job not found');
    if (record.queue !== 'knowledge-etl')
      throw new BadRequestException('Only ETL imports can be paused');
    if (record.status !== 'ACTIVE')
      throw new BadRequestException('Only an active job can be paused');
    await redis.set(AdminService.controlKey(id), 'paused');
    try {
      await prisma.job.update({ where: { id }, data: { status: 'PAUSED' } });
    } catch (error) {
      await redis.del(AdminService.controlKey(id));
      throw error;
    }

    return { id, status: 'PAUSED' as const };
  }

  static async resumeJob(id: string) {
    const record = await prisma.job.findUnique({ where: { id } });
    if (!record) throw new NotFoundException('Job not found');
    const control = await redis.get(AdminService.controlKey(id));
    if (record.status !== 'PAUSED' && control !== 'paused')
      throw new BadRequestException('Only a paused job can be resumed');
    await redis.del(AdminService.controlKey(id));
    await prisma.job.update({ where: { id }, data: { status: 'ACTIVE' } });

    return { id, status: 'ACTIVE' as const };
  }

  static async deleteJob(id: string) {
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
    await redis.del(AdminService.controlKey(id));
    await prisma.job.delete({ where: { id } });

    return { id, deleted: true };
  }
}

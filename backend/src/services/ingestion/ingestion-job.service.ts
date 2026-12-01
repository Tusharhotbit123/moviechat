import { and, count, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { IngestionJob, IngestionJobLog, type IngestionJobStatus, type IngestionLogLevel } from '@drizzle/schema.js';
import { db } from '@/config';
import { BadRequestException, ConflictException, NotFoundException } from '@/config/errors';
import { logger } from '@/config/logger';
import { CsvManifest } from './csv-manifest.js';
import type { CsvMapping, IngestionEvent, MovieCsvRow } from './types.js';
import { WikipediaIngestionService } from './wikipedia-ingestion.service.js';

type Job = typeof IngestionJob.$inferSelect;
type JobLog = typeof IngestionJobLog.$inferSelect;
type JobWithLogs = Job & { logs?: JobLog[] };
type Status = (typeof IngestionJobStatus.enumValues)[number];
type Level = (typeof IngestionLogLevel.enumValues)[number];
type Log = Readonly<{ message: string; stage: string; level?: Level }>;
type LogOptions = { level?: Level; stage?: string; document?: string };
/** An uploaded CSV file (no HTTP framework types: routing is rebuilt separately). */
export type CsvUpload = Readonly<{ originalname: string; size: number; buffer: Buffer }>;

/**
 * Wikipedia ingestion jobs: a CSV of movies is fetched, chunked, embedded and stored. Jobs run in the API process on
 * the same database; the record holds status, progress and logs, and pause / cancel are flags the run checks between
 * documents. Only one ingestion can be active at a time (a partial unique index).
 */
export class IngestionJobService {

  /** Jobs running in this process; an active record not in here was cut off by a restart. */
  private static readonly running = new Set<string>();
  private static readonly active: Status[] = ['PENDING', 'RUNNING', 'PAUSED'];
  private static readonly terminal: Status[] = ['COMPLETED', 'FAILED', 'CANCELLED'];

  private static present(job: JobWithLogs) {

    const now = Date.now();
    const startedAtMs = job.startedAt?.getTime();
    const finishedAtMs = job.finishedAt?.getTime();
    const elapsedTimeMs = startedAtMs ? Math.max(0, (finishedAtMs ?? now) - startedAtMs) : 0;
    const remaining = Math.max(0, job.totalDocuments - job.processedDocuments);
    const etaMs
      = job.processedDocuments > 0 && IngestionJobService.active.includes(job.status)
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

    const [items, [total]] = await Promise.all([
      db.select().from(IngestionJob).orderBy(desc(IngestionJob.createdAt)).limit(limit).offset((page - 1) * limit),
      db.select({ n: count() }).from(IngestionJob),
    ]);

    return { items: items.map((job) => IngestionJobService.present(job)), total: total?.n ?? 0 };

  }

  static async get(id: string, includeLogs = true) {

    const [job] = await db.select().from(IngestionJob).where(eq(IngestionJob.id, id));
    if (!job) throw new NotFoundException('Ingestion job not found');
    if (!includeLogs) return IngestionJobService.present(job);
    const logs = await db
      .select()
      .from(IngestionJobLog)
      .where(eq(IngestionJobLog.jobId, id))
      .orderBy(desc(IngestionJobLog.createdAt))
      .limit(500);

    return IngestionJobService.present({ ...job, logs: logs.reverse() });

  }

  static async start(file: CsvUpload, mapping: CsvMapping, createdById: string) {

    const movies = CsvManifest.parse(file.buffer, mapping);
    await IngestionJobService.reconcileActiveJobs();
    let record: Job;
    try {

      record = await db.transaction(async (transaction) => {

        const [created] = await transaction
          .insert(IngestionJob)
          .values({
            totalDocuments: movies.length,
            currentStage: 'queued',
            createdById,
            payload: { fileName: file.originalname, size: file.size, mapping },
          })
          .returning();
        await transaction.insert(IngestionJobLog).values({
          jobId: created!.id,
          stage: 'queued',
          message: `Queued ${movies.length.toLocaleString()} documents for ingestion.`,
        });

        return created!;

      });

    } catch (error) {

      if (IngestionJobService.pgCode(error) === '23505') throw new ConflictException('Another ingestion job is already active');
      throw error;

    }

    IngestionJobService.running.add(record.id);
    void IngestionJobService.run(record.id, movies)
      .catch((error: unknown) => logger.error({ error, ingestionJobId: record.id }, 'Ingestion run failed'))
      .finally(() => IngestionJobService.running.delete(record.id));

    return IngestionJobService.present(record);

  }

  static async pause(id: string) {

    const job = await IngestionJobService.find(id);
    if (job.status === 'PAUSED' && job.paused) return IngestionJobService.present(job);
    if (job.status !== 'RUNNING') throw new BadRequestException('Only a running ingestion can be paused');
    if (job.cancelRequested) throw new BadRequestException('A cancelled ingestion cannot be paused');
    const updated = await IngestionJobService.transition(
      id,
      and(eq(IngestionJob.status, 'RUNNING'), eq(IngestionJob.cancelRequested, false)),
      { paused: true, status: 'PAUSED' },
      { stage: 'pause_requested', message: 'Pause requested. The worker will pause after the current document.' },
    );
    if (updated) return IngestionJobService.present(updated);
    const latest = await IngestionJobService.find(id);
    if (latest.status === 'PAUSED' && latest.paused) return IngestionJobService.present(latest);
    throw new BadRequestException('Only a running ingestion can be paused');

  }

  static async resume(id: string) {

    const job = await IngestionJobService.find(id);
    if (job.status === 'RUNNING' && !job.paused) return IngestionJobService.present(job);
    if (job.status !== 'PAUSED' || !job.paused) throw new BadRequestException('Only a paused ingestion can be resumed');
    if (job.cancelRequested) throw new BadRequestException('A cancelled ingestion cannot be resumed');
    const updated = await IngestionJobService.transition(
      id,
      and(eq(IngestionJob.status, 'PAUSED'), eq(IngestionJob.paused, true), eq(IngestionJob.cancelRequested, false)),
      { paused: false, status: 'RUNNING', currentStage: 'resuming' },
      { stage: 'resuming', message: 'Ingestion resumed.' },
    );
    if (updated) return IngestionJobService.present(updated);
    const latest = await IngestionJobService.find(id);
    if (latest.status === 'RUNNING' && !latest.paused) return IngestionJobService.present(latest);
    throw new BadRequestException('Only a paused ingestion can be resumed');

  }

  static async cancel(id: string) {

    const job = await IngestionJobService.find(id);
    if (IngestionJobService.terminal.includes(job.status)) return IngestionJobService.present(job);
    const updated = job.cancelRequested
      ? job
      : await IngestionJobService.transition(
          id,
          and(inArray(IngestionJob.status, IngestionJobService.active), eq(IngestionJob.cancelRequested, false)),
          { cancelRequested: true, paused: false, status: 'RUNNING', currentStage: 'cancellation_requested' },
          {
            level: 'WARN',
            stage: 'cancellation_requested',
            message: 'Cancellation requested. The current document will finish before the job stops.',
          },
        );
    const latest = updated ?? (await IngestionJobService.find(id));
    if (!latest.cancelRequested) {

      if (IngestionJobService.terminal.includes(latest.status)) return IngestionJobService.present(latest);
      throw new BadRequestException('The ingestion cannot be cancelled');

    }
    if (!IngestionJobService.running.has(id)) await IngestionJobService.markCancelled(id);

    return IngestionJobService.get(id, false);

  }

  static async delete(id: string) {

    const [job] = await db.select().from(IngestionJob).where(eq(IngestionJob.id, id));
    if (!job) return { id, deleted: true };
    if (!IngestionJobService.terminal.includes(job.status))
      throw new BadRequestException('Only completed, failed, or cancelled ingestion jobs can be deleted');
    if (IngestionJobService.running.has(id)) throw new BadRequestException('An active ingestion job cannot be deleted');
    await db.delete(IngestionJob).where(eq(IngestionJob.id, id));

    return { id, deleted: true };

  }

  static async appendLog(jobId: string, message: string, options: LogOptions = {}) {

    await db.insert(IngestionJobLog).values({ jobId, message, level: options.level ?? 'INFO', stage: options.stage, document: options.document });

  }

  static async runtimeState(id: string) {

    const job = await IngestionJobService.find(id);

    const { status, paused, cancelRequested, processedDocuments } = job;

    return { status, paused, cancelRequested, processedDocuments };

  }

  static async markRunning(id: string): Promise<boolean> {

    return Boolean(await IngestionJobService.transition(
      id,
      and(eq(IngestionJob.status, 'PENDING'), eq(IngestionJob.paused, false), eq(IngestionJob.cancelRequested, false)),
      { status: 'RUNNING', startedAt: new Date(), finishedAt: null, error: null, currentStage: 'starting' },
      { stage: 'starting', message: 'Ingestion worker started.' },
    ));

  }

  static async markCancelled(id: string): Promise<void> {

    await IngestionJobService.transition(
      id,
      inArray(IngestionJob.status, IngestionJobService.active),
      { status: 'CANCELLED', cancelRequested: false, paused: false, currentDocument: null, currentStage: null, finishedAt: new Date() },
      { level: 'WARN', stage: 'cancelled', message: 'Ingestion cancelled gracefully.' },
    );

  }

  static async markCompleted(id: string, result: Record<string, unknown>): Promise<boolean> {

    return Boolean(await IngestionJobService.transition(
      id,
      and(inArray(IngestionJob.status, IngestionJobService.active), eq(IngestionJob.cancelRequested, false)),
      { status: 'COMPLETED', cancelRequested: false, paused: false, currentDocument: null, currentStage: null, finishedAt: new Date(), result },
      { stage: 'completed', message: 'Ingestion completed successfully.' },
    ));

  }

  static async markFailed(id: string, error: unknown): Promise<boolean> {

    const message = error instanceof Error ? error.message : String(error);

    return Boolean(await IngestionJobService.transition(
      id,
      and(inArray(IngestionJob.status, IngestionJobService.active), eq(IngestionJob.cancelRequested, false)),
      { status: 'FAILED', cancelRequested: false, paused: false, currentDocument: null, currentStage: null, finishedAt: new Date(), error: message },
      { level: 'ERROR', stage: 'failed', message },
    ));

  }

  /** Marks active jobs that no longer run in this process (cut off by a restart) as failed. */
  static async reconcileActiveJobs() {

    const jobs = await db
      .select({ id: IngestionJob.id, cancelRequested: IngestionJob.cancelRequested })
      .from(IngestionJob)
      .where(inArray(IngestionJob.status, IngestionJobService.active));
    const orphaned = jobs.filter(({ id }) => !IngestionJobService.running.has(id));
    for (const job of orphaned)
      if (job.cancelRequested || !(await IngestionJobService.markFailed(job.id, 'The ingestion was interrupted by a restart; start it again.')))
        await IngestionJobService.markCancelled(job.id);

    return { checked: jobs.length, recovered: orphaned.length };

  }

  /**
   * Runs one ingestion: fetch, chunk, embed and store each movie, keeping the
   * record's progress, snapshot and logs current. Pause and cancel are read
   * from the record between documents.
   */
  private static async run(
    id: string,
    rows: MovieCsvRow[],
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

      const run = await WikipediaIngestionService.ingest(
        rows,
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
              ? Math.max(0, Math.round((elapsedMs / processed) * (event.total - processed)))
              : null,
            movies: [...movies.values()],
            startedAt: new Date(startedAt).toISOString(),
          };
          await db
            .update(IngestionJob)
            .set({
              totalDocuments: event.total,
              processedDocuments: processed,
              failedDocuments: failed,
              skippedDocuments: skipped,
              currentDocument,
              currentStage: event.stage,
              result: snapshot,
            })
            .where(eq(IngestionJob.id, id));

        },
        checkpoint,
      );

      const result = { ...snapshot, elapsedMs: Date.now() - startedAt };
      if (run.cancelled || !(await IngestionJobService.markCompleted(id, result)))
        await IngestionJobService.markCancelled(id);

    } catch (error) {

      if (!(await IngestionJobService.markFailed(id, error))) await IngestionJobService.markCancelled(id);
      throw error;

    }

  }

  private static async find(id: string): Promise<Job> {

    const [job] = await db.select().from(IngestionJob).where(eq(IngestionJob.id, id));
    if (!job) throw new NotFoundException('Ingestion job not found');

    return job;

  }

  /** One guarded status change plus its log line, atomically; `undefined` when the guard no longer matches. */
  private static transition(id: string, guard: SQL | undefined, set: Partial<Job>, log: Log): Promise<Job | undefined> {

    return db.transaction(async (transaction) => {

      const where = and(eq(IngestionJob.id, id), guard);
      const [updated] = await transaction.update(IngestionJob).set(set).where(where).returning();
      if (updated) await transaction.insert(IngestionJobLog).values({ jobId: id, ...log });

      return updated;

    });

  }

  /** The Postgres error code, also when Drizzle wraps the driver error. */
  private static pgCode(error: unknown): unknown {

    const value = error as { code?: unknown; cause?: { code?: unknown } } | null;

    return value?.code ?? value?.cause?.code;

  }

}

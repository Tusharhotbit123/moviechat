import type { IngestionJob } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/config';
import { queues } from '@/queues';
import { IngestionJobService } from '@/services/admin';

const job = (overrides: Partial<IngestionJob> = {}): IngestionJob => ({
  id: '1c09de37-4c83-4781-86cb-48a0764493a9',
  bullJobId: null,
  status: 'RUNNING',
  totalDocuments: 10,
  processedDocuments: 4,
  failedDocuments: 1,
  skippedDocuments: 0,
  currentDocument: 'Arrival (2016)',
  currentStage: 'embedding',
  startedAt: new Date(Date.now() - 4000),
  finishedAt: null,
  cancelRequested: false,
  paused: false,
  error: null,
  payload: {},
  result: null,
  createdById: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const finishedAtFromUpdate = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null || !('data' in value)) return undefined;
  const data: unknown = value.data;
  if (typeof data !== 'object' || data === null || !('finishedAt' in data))
    return undefined;

  return data.finishedAt;
};

const dataFromUpdate = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || !('data' in value)) return {};
  const data: unknown = value.data;

  return typeof data === 'object' && data !== null
    ? (data as Record<string, unknown>)
    : {};
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('IngestionJobService controls', () => {
  it('pauses a running job and records a persistent control state', async () => {
    vi.spyOn(prisma.ingestionJob, 'findUnique').mockResolvedValue(job());
    const update = vi
      .spyOn(prisma.ingestionJob, 'update')
      .mockResolvedValue(job({ status: 'PAUSED', paused: true }));

    const result = await IngestionJobService.pause(
      '1c09de37-4c83-4781-86cb-48a0764493a9',
    );

    expect(result).toMatchObject({ status: 'PAUSED', paused: true });
    const updateCall: unknown = update.mock.calls[0]?.[0];
    expect(updateCall).toMatchObject({
      data: { status: 'PAUSED', paused: true },
    });
  });

  it('makes repeated pause requests idempotent', async () => {
    const paused = job({ status: 'PAUSED', paused: true });
    const find = vi.spyOn(prisma.ingestionJob, 'findUnique').mockResolvedValue(paused);
    const update = vi.spyOn(prisma.ingestionJob, 'update');

    await expect(IngestionJobService.pause(paused.id)).resolves.toMatchObject({
      status: 'PAUSED',
    });
    expect(find).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
  });

  it('resumes a paused job without resetting progress', async () => {
    vi.spyOn(prisma.ingestionJob, 'findUnique').mockResolvedValue(
      job({ status: 'PAUSED', paused: true }),
    );
    vi.spyOn(prisma.ingestionJob, 'update').mockResolvedValue(
      job({ status: 'RUNNING', paused: false }),
    );

    await expect(
      IngestionJobService.resume('1c09de37-4c83-4781-86cb-48a0764493a9'),
    ).resolves.toMatchObject({
      status: 'RUNNING',
      processedDocuments: 4,
    });
  });

  it('deletes a missing terminal job idempotently', async () => {
    vi.spyOn(prisma.ingestionJob, 'findUnique').mockResolvedValue(null);

    await expect(
      IngestionJobService.delete('1c09de37-4c83-4781-86cb-48a0764493a9'),
    ).resolves.toEqual({
      id: '1c09de37-4c83-4781-86cb-48a0764493a9',
      deleted: true,
    });
  });

  it('does not overwrite a cancellation requested as the final document completes', async () => {
    vi.spyOn(prisma.ingestionJob, 'update').mockRejectedValue({ code: 'P2025' });

    await expect(
      IngestionJobService.markCompleted('1c09de37-4c83-4781-86cb-48a0764493a9', {}),
    ).resolves.toBe(false);
  });

  it('normalizes cancellation of an active BullMQ job without a paused mismatch', async () => {
    const running = job({ bullJobId: 'bull-1' });
    const cancellationRequested = job({
      bullJobId: 'bull-1',
      status: 'RUNNING',
      paused: false,
      cancelRequested: true,
      currentStage: 'cancellation_requested',
    });
    vi.spyOn(prisma.ingestionJob, 'findUnique')
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(cancellationRequested);
    const update = vi
      .spyOn(prisma.ingestionJob, 'update')
      .mockResolvedValue(cancellationRequested);
    const normalize = vi
      .spyOn(prisma.ingestionJob, 'updateMany')
      .mockResolvedValue({ count: 1 });
    vi.spyOn(queues.knowledgeEtl, 'getJob').mockResolvedValue({
      getState: vi.fn().mockResolvedValue('active'),
    } as never);

    await expect(IngestionJobService.cancel(running.id)).resolves.toMatchObject({
      status: 'RUNNING',
      paused: false,
      cancelRequested: true,
    });
    const cancellationUpdate: unknown = update.mock.calls[0]?.[0];
    const normalizationUpdate: unknown = normalize.mock.calls[0]?.[0];
    expect(cancellationUpdate).toMatchObject({
      data: {
        status: 'RUNNING',
        paused: false,
        cancelRequested: true,
      },
    });
    expect(normalizationUpdate).toMatchObject({
      data: {
        status: 'RUNNING',
        paused: false,
        currentStage: 'cancellation_requested',
      },
    });
  });

  it('terminalizes a cancelled job atomically and clears all control state', async () => {
    const update = vi.spyOn(prisma.ingestionJob, 'update').mockResolvedValue(
      job({
        status: 'CANCELLED',
        cancelRequested: false,
        paused: false,
        currentDocument: null,
        currentStage: null,
        finishedAt: new Date(),
      }),
    );

    await IngestionJobService.markCancelled(job().id);

    const terminalUpdate: unknown = update.mock.calls[0]?.[0];
    expect(terminalUpdate).toMatchObject({
      where: {
        status: { in: ['PENDING', 'RUNNING', 'PAUSED'] },
      },
      data: {
        status: 'CANCELLED',
        cancelRequested: false,
        paused: false,
        currentDocument: null,
        currentStage: null,
      },
    });
    expect(finishedAtFromUpdate(terminalUpdate)).toBeInstanceOf(Date);
  });
});

describe('IngestionJobService reconciliation', () => {
  it('does not fail a new record while its BullMQ ID is being linked', async () => {
    vi.spyOn(prisma.ingestionJob, 'findMany').mockResolvedValue([
      job({ status: 'PENDING', bullJobId: null, createdAt: new Date() }),
    ]);
    vi.spyOn(queues.knowledgeEtl, 'getJobs').mockResolvedValue([]);
    const update = vi.spyOn(prisma.ingestionJob, 'updateMany');

    await expect(IngestionJobService.reconcileActiveJobs()).resolves.toMatchObject({
      checked: 1,
      recovered: 0,
      active: 1,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('cancels an orphaned record when cancellation was requested', async () => {
    const orphan = job({
      bullJobId: 'missing',
      status: 'PAUSED',
      paused: false,
      cancelRequested: true,
      createdAt: new Date(Date.now() - 60_000),
    });
    vi.spyOn(prisma.ingestionJob, 'findMany').mockResolvedValue([orphan]);
    vi.spyOn(queues.knowledgeEtl, 'getJob').mockResolvedValue(undefined);
    vi.spyOn(queues.knowledgeEtl, 'getJobs').mockResolvedValue([]);
    const update = vi
      .spyOn(prisma.ingestionJob, 'update')
      .mockResolvedValue(job({ status: 'CANCELLED' }));

    await expect(IngestionJobService.reconcileActiveJobs()).resolves.toEqual({
      checked: 1,
      recovered: 1,
      active: 0,
      orphanedBullJobs: 0,
    });
    const cancellationUpdate: unknown = update.mock.calls[0]?.[0];
    expect(cancellationUpdate).toMatchObject({
      data: {
        status: 'CANCELLED',
        cancelRequested: false,
        paused: false,
        currentStage: null,
      },
    });
    expect(finishedAtFromUpdate(cancellationUpdate)).toBeInstanceOf(Date);
  });

  it('fails an orphaned active record when no cancellation was requested', async () => {
    const orphan = job({
      bullJobId: 'lost-after-redis-restart',
      createdAt: new Date(Date.now() - 60_000),
    });
    vi.spyOn(prisma.ingestionJob, 'findMany').mockResolvedValue([orphan]);
    vi.spyOn(queues.knowledgeEtl, 'getJob').mockResolvedValue(undefined);
    vi.spyOn(queues.knowledgeEtl, 'getJobs').mockResolvedValue([]);
    const update = vi
      .spyOn(prisma.ingestionJob, 'update')
      .mockResolvedValue(job({ status: 'FAILED' }));

    const result = await IngestionJobService.reconcileActiveJobs();

    expect(result.recovered).toBe(1);
    const failureUpdate: unknown = update.mock.calls[0]?.[0];
    expect(failureUpdate).toMatchObject({
      data: {
        status: 'FAILED',
        currentStage: null,
      },
    });
    expect(finishedAtFromUpdate(failureUpdate)).toBeInstanceOf(Date);
  });

  it('preserves a running record when its BullMQ job is still active', async () => {
    const running = job({ bullJobId: 'active-after-worker-restart' });
    vi.spyOn(prisma.ingestionJob, 'findMany').mockResolvedValue([running]);
    vi.spyOn(queues.knowledgeEtl, 'getJob').mockResolvedValue({
      getState: vi.fn().mockResolvedValue('active'),
    } as never);
    vi.spyOn(queues.knowledgeEtl, 'getJobs').mockResolvedValue([]);
    const update = vi
      .spyOn(prisma.ingestionJob, 'updateMany')
      .mockResolvedValue({ count: 1 });

    await expect(IngestionJobService.reconcileActiveJobs()).resolves.toMatchObject({
      checked: 1,
      recovered: 0,
      active: 1,
    });
    const runningUpdate: unknown = update.mock.calls[0]?.[0];
    expect(runningUpdate).toMatchObject({
      where: {
        id: running.id,
        status: 'RUNNING',
        paused: false,
        cancelRequested: false,
        updatedAt: running.updatedAt,
      },
      data: { status: 'RUNNING', paused: false },
    });
    expect(dataFromUpdate(runningUpdate)).not.toHaveProperty('cancelRequested');
  });

  it('repairs a paused status so paused cannot be false', async () => {
    const inconsistent = job({
      bullJobId: 'paused-job',
      status: 'PAUSED',
      paused: false,
    });
    vi.spyOn(prisma.ingestionJob, 'findMany').mockResolvedValue([inconsistent]);
    vi.spyOn(queues.knowledgeEtl, 'getJob').mockResolvedValue({
      getState: vi.fn().mockResolvedValue('active'),
    } as never);
    vi.spyOn(queues.knowledgeEtl, 'getJobs').mockResolvedValue([]);
    const update = vi
      .spyOn(prisma.ingestionJob, 'updateMany')
      .mockResolvedValue({ count: 1 });

    await IngestionJobService.reconcileActiveJobs();

    const pausedUpdate: unknown = update.mock.calls[0]?.[0];
    expect(pausedUpdate).toMatchObject({
      data: { status: 'PAUSED', paused: true },
    });
  });

  it('removes a queued BullMQ job whose ingestion record was deleted', async () => {
    vi.spyOn(prisma.ingestionJob, 'findMany').mockResolvedValue([]);
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(queues.knowledgeEtl, 'getJobs').mockResolvedValue([
      {
        data: { ingestionJobId: '1c09de37-4c83-4781-86cb-48a0764493a9' },
        remove,
      },
    ] as never);
    vi.spyOn(prisma.ingestionJob, 'findUnique').mockResolvedValue(null);

    await expect(IngestionJobService.reconcileActiveJobs()).resolves.toMatchObject({
      orphanedBullJobs: 1,
    });
    expect(remove).toHaveBeenCalledOnce();
  });

  it('is stable across repeated reconciliation cycles', async () => {
    vi.spyOn(prisma.ingestionJob, 'findMany')
      .mockResolvedValueOnce([
        job({ bullJobId: null, createdAt: new Date(Date.now() - 60_000) }),
      ])
      .mockResolvedValueOnce([]);
    vi.spyOn(queues.knowledgeEtl, 'getJobs').mockResolvedValue([]);
    vi.spyOn(prisma.ingestionJob, 'update').mockResolvedValue(job({ status: 'FAILED' }));

    await expect(IngestionJobService.reconcileActiveJobs()).resolves.toMatchObject({
      recovered: 1,
    });
    await expect(IngestionJobService.reconcileActiveJobs()).resolves.toMatchObject({
      checked: 0,
      recovered: 0,
    });
  });
});

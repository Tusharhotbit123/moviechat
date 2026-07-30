import type { IngestionJob } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/config';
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

  it('makes repeated pause and cancellation requests idempotent', async () => {
    const paused = job({ status: 'PAUSED', paused: true });
    const find = vi
      .spyOn(prisma.ingestionJob, 'findUnique')
      .mockResolvedValueOnce(paused)
      .mockResolvedValueOnce(
        job({ cancelRequested: true, currentStage: 'cancellation_requested' }),
      );
    const update = vi.spyOn(prisma.ingestionJob, 'update');

    await expect(IngestionJobService.pause(paused.id)).resolves.toMatchObject({
      status: 'PAUSED',
    });
    await expect(IngestionJobService.cancel(paused.id)).resolves.toMatchObject({
      cancelRequested: true,
    });
    expect(find).toHaveBeenCalledTimes(2);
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
});

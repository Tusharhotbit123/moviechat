import type { KnowledgeBaseTransferJob } from '@prisma/client';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/config';
import { BadRequestException, ConflictException } from '@/exceptions';
import { KNOWLEDGE_BASE_TABLES, KnowledgeBaseTransferService } from '@/services/admin';

const transfer = (
  overrides: Partial<KnowledgeBaseTransferJob> = {},
): KnowledgeBaseTransferJob => ({
  id: 'a7f45fc7-04a9-42ea-9cf2-b68e62036535',
  type: 'EXPORT',
  mode: null,
  status: 'COMPLETED',
  progress: 100,
  currentStage: 'completed',
  fileName: 'moviechat-knowledge-base.dump',
  archivePath: '/tmp/moviechat-knowledge-base.dump',
  fileSize: 1024n,
  checksum: 'a'.repeat(64),
  error: null,
  startedAt: new Date('2026-01-01T00:00:00Z'),
  finishedAt: new Date('2026-01-01T00:01:00Z'),
  createdById: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:01:00Z'),
  ...overrides,
});

afterEach(() => vi.restoreAllMocks());

describe('knowledge-base transfer boundaries', () => {
  it('exports only knowledge tables and excludes identity and admin data', () => {
    expect(KNOWLEDGE_BASE_TABLES).toEqual(
      expect.arrayContaining([
        'movies',
        'knowledge_documents',
        'knowledge_chunks',
        'movie_embeddings',
      ]),
    );
    expect(KNOWLEDGE_BASE_TABLES).not.toEqual(
      expect.arrayContaining([
        'users',
        'sessions',
        'refresh_tokens',
        'roles',
        'audit_logs',
        'ingestion_jobs',
      ]),
    );
  });

  it('does not expose the server archive path in transfer responses', async () => {
    vi.spyOn(prisma.knowledgeBaseTransferJob, 'findMany').mockResolvedValue([transfer()]);

    const [result] = await KnowledgeBaseTransferService.list();

    expect(result).toMatchObject({
      fileName: 'moviechat-knowledge-base.dump',
      fileSize: 1024,
      downloadAvailable: true,
    });
    expect(result).not.toHaveProperty('archivePath');
  });

  it('rejects an export path outside the configured storage root', async () => {
    vi.spyOn(prisma.knowledgeBaseTransferJob, 'findUnique').mockResolvedValue(
      transfer({ archivePath: '/tmp/outside.dump' }),
    );

    await expect(
      KnowledgeBaseTransferService.download('a7f45fc7-04a9-42ea-9cf2-b68e62036535'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('deletes a terminal transfer and its stored archive', async () => {
    const id = 'a7f45fc7-04a9-42ea-9cf2-b68e62036535';
    const archivePath = path.join(
      KnowledgeBaseTransferService.storageRoot(),
      `${id}.export.dump`,
    );
    vi.spyOn(prisma.knowledgeBaseTransferJob, 'findUnique').mockResolvedValue(
      transfer({ id, archivePath, status: 'FAILED' }),
    );
    const remove = vi.spyOn(fs, 'rm').mockResolvedValue();
    const deleteRecord = vi
      .spyOn(prisma.knowledgeBaseTransferJob, 'delete')
      .mockResolvedValue(transfer({ id, archivePath, status: 'FAILED' }));

    await expect(KnowledgeBaseTransferService.delete(id)).resolves.toEqual({
      id,
      deleted: true,
    });
    expect(remove).toHaveBeenCalledWith(archivePath, { force: true });
    expect(deleteRecord).toHaveBeenCalledWith({ where: { id } });
  });

  it('does not delete an active transfer', async () => {
    vi.spyOn(prisma.knowledgeBaseTransferJob, 'findUnique').mockResolvedValue(
      transfer({ status: 'RUNNING' }),
    );
    const deleteRecord = vi.spyOn(prisma.knowledgeBaseTransferJob, 'delete');

    await expect(
      KnowledgeBaseTransferService.delete('a7f45fc7-04a9-42ea-9cf2-b68e62036535'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(deleteRecord).not.toHaveBeenCalled();
  });

  it('blocks imports while ingestion is active', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'moviechat-kb-test-'));
    const upload = path.join(directory, 'upload.dump');
    await fs.writeFile(upload, 'fixture');
    vi.spyOn(prisma, '$transaction').mockImplementation(async (operation) => {
      if (typeof operation !== 'function')
        throw new Error('Expected transaction callback');

      return operation({
        $executeRaw: vi.fn(),
        ingestionJob: {
          findFirst: vi.fn().mockResolvedValue({
            id: '5427dd2c-8f56-4d50-86ad-f3c810273a98',
          }),
        },
      } as never);
    });

    try {
      await expect(
        KnowledgeBaseTransferService.startImport(
          upload,
          'archive.dump',
          'MERGE',
          '35829b74-ac28-4d8c-9411-fcb0bb7ccf4c',
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});

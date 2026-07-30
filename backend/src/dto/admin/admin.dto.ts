import { z } from 'zod';

export const adminPaginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const liveSyncSchema = z
  .object({
    mode: z.enum(['feed', 'search']).default('feed'),
    query: z.string().trim().min(1).max(200).optional(),
    pages: z.coerce.number().int().min(1).max(20).default(1),
  })
  .refine((value) => value.mode !== 'search' || Boolean(value.query), {
    message: 'A query is required in search mode',
  });

export const schedulerSchema = z.object({
  pattern: z.string().trim().min(5).max(100),
  pages: z.coerce.number().int().min(1).max(20).default(2),
});

export const enqueueJobSchema = z.object({
  queue: z.enum(['embeddings', 'knowledgeEtl', 'cleanup', 'summary']),
  name: z.string().min(1).max(100),
  payload: z.record(z.unknown()).default({}),
});

export const jobIdSchema = z.object({ id: z.string().uuid() });

export const csvMappingSchema = z.object({
  title: z.string().min(1).optional(),
  year: z.string().min(1).optional(),
  imdbId: z.string().min(1).optional(),
});

export const knowledgeBaseImportSchema = z.object({
  mode: z.enum(['REPLACE', 'MERGE']),
});

export type AdminPaginationDto = z.infer<typeof adminPaginationSchema>;
export type LiveSyncDto = z.infer<typeof liveSyncSchema>;
export type SchedulerDto = z.infer<typeof schedulerSchema>;
export type EnqueueJobDto = z.infer<typeof enqueueJobSchema>;
export type CsvMappingDto = z.infer<typeof csvMappingSchema>;
export type KnowledgeBaseImportDto = z.infer<typeof knowledgeBaseImportSchema>;

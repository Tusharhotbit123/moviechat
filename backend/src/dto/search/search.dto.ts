import { z } from 'zod';

export const searchQuerySchema = z.object({
  q: z.string().min(2).max(1000),
  topK: z.coerce.number().int().min(1).max(20).default(8),
  sourceType: z.string().optional(),
});

export type SearchQueryDto = z.infer<typeof searchQuerySchema>;

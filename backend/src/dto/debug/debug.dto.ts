import { z } from 'zod';

export const debugQuerySchema = z.object({
  query: z.string().min(1).max(10_000),
});

export const debugRetrieveSchema = debugQuerySchema.extend({
  topK: z.number().int().min(1).max(20).optional(),
});

const conversationItemSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(10_000),
});

export const debugContextSchema = debugRetrieveSchema.extend({
  conversation: z.array(conversationItemSchema).max(20).optional(),
  statistics: z.record(z.unknown()).optional(),
  metadata: z.record(z.unknown()).optional(),
  maximumTokens: z.number().int().min(100).max(20_000).optional(),
});

export const debugPromptSchema = debugContextSchema;

export const debugGenerateSchema = z.object({
  template: z.enum([
    'GREETING',
    'RAG_QUESTION',
    'MOVIE_RECOMMENDATION',
    'MOVIE_COMPARISON',
    'DATABASE_STATISTICS',
    'METADATA_QUERY',
    'FOLLOW_UP_CONVERSATION',
    'CASUAL_CONVERSATION',
    'UNKNOWN_QUERY',
  ]),
  systemPrompt: z.string().min(1).max(100_000),
  userPrompt: z.string().min(1).max(100_000),
  estimatedTokens: z.number().int().nonnegative(),
});

export const debugPostprocessSchema = z.object({
  generation: z.object({
    response: z.string().max(100_000),
    model: z.string().min(1),
    provider: z.string().min(1),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    generationTimeMs: z.number().nonnegative(),
    finishReason: z.enum(['stop', 'length']),
  }),
  sources: z
    .array(
      z.object({
        id: z.string().min(1),
        source: z.string().min(1),
        section: z.string().min(1).optional(),
      }),
    )
    .max(100)
    .optional(),
  citationIds: z.array(z.string().min(1)).max(100).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type DebugQueryDto = z.infer<typeof debugQuerySchema>;
export type DebugRetrieveDto = z.infer<typeof debugRetrieveSchema>;
export type DebugContextDto = z.infer<typeof debugContextSchema>;
export type DebugPromptDto = z.infer<typeof debugPromptSchema>;
export type DebugGenerateDto = z.infer<typeof debugGenerateSchema>;
export type DebugPostprocessDto = z.infer<typeof debugPostprocessSchema>;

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

export const debugPromptSchema = debugRetrieveSchema.extend({
  conversation: z.array(conversationItemSchema).max(20).optional(),
});

export const debugGenerateSchema = z.object({
  systemPrompt: z.string().min(1).max(100_000),
  userPrompt: z.string().min(1).max(100_000),
  history: z.array(conversationItemSchema).max(20).default([]),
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
  metadata: z.record(z.unknown()).optional(),
});

export type DebugQueryDto = z.infer<typeof debugQuerySchema>;
export type DebugRetrieveDto = z.infer<typeof debugRetrieveSchema>;
export type DebugPromptDto = z.infer<typeof debugPromptSchema>;
export type DebugGenerateDto = z.infer<typeof debugGenerateSchema>;
export type DebugPostprocessDto = z.infer<typeof debugPostprocessSchema>;

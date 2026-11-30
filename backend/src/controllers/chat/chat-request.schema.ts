import { z } from 'zod';

/** One earlier message; the pipeline trims long ones and keeps the latest within its budget. */
const historyMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(20_000),
});

export const chatRequestSchema = z.object({
  query: z.string().trim().min(1).max(2_000),
  /** Earlier messages, oldest first. */
  history: z.array(historyMessageSchema).max(50).default([]),
});

export type ChatRequestDto = z.infer<typeof chatRequestSchema>;

import { z } from 'zod';

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).default('New conversation'),
});
export const conversationIdSchema = z.object({ id: z.string().uuid() });
export const listConversationSchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const streamChatParamsSchema = z.object({ conversationId: z.string().uuid() });
export const streamChatBodySchema = z.object({
  message: z.string().trim().min(1).max(8000),
});

export type StreamChatParamsDto = z.infer<typeof streamChatParamsSchema>;
export type StreamChatBodyDto = z.infer<typeof streamChatBodySchema>;

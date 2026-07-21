import { z } from 'zod';

export const streamChatParamsSchema = z.object({ conversationId: z.string().uuid() });
export const streamChatBodySchema = z.object({
  message: z.string().trim().min(1).max(8000),
});

export type StreamChatParamsDto = z.infer<typeof streamChatParamsSchema>;
export type StreamChatBodyDto = z.infer<typeof streamChatBodySchema>;

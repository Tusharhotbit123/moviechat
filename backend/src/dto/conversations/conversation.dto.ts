import { z } from 'zod';

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).default('New conversation'),
});
export const conversationIdSchema = z.object({ id: z.string().uuid() });
export const listConversationSchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateConversationDto = z.infer<typeof createConversationSchema>;
export type ConversationIdDto = z.infer<typeof conversationIdSchema>;
export type ListConversationDto = z.infer<typeof listConversationSchema>;

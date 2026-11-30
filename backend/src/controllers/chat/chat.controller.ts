import type { Request, Response } from 'express';
import { ValidationException } from '@/config/errors';
import { chatRequestSchema } from '@/controllers/chat/chat-request.schema.js';
import { success } from '@/controllers/api-response.js';
import { ChatPipeline } from '@/services/chat/chat-pipeline.service.js';

/**
 * The chat microservice's only endpoint: one question plus earlier messages
 * in, one answer out. Stateless: conversations, users and history storage
 * belong to the caller.
 */
export class ChatController {
  static async answer(req: Request, res: Response) {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationException(parsed.error.flatten());

    return success(res, await ChatPipeline.run(parsed.data));
  }
}

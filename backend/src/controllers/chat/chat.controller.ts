import type { Request, Response } from 'express';
import { BadRequestException } from '@/config/errors';
import { ChatPipeline, type ChatPipelineInput } from '@/services/chat/chat-pipeline.service.js';

/**
 * The chat microservice's only endpoint: one question plus earlier messages
 * in, one answer out. Stateless: conversations, users and history storage
 * belong to the caller.
 */
export class ChatController {

  static async answer(req: Request, res: Response): Promise<void> {

    const { query, history } = (req.body ?? {}) as Partial<ChatPipelineInput>;
    if (typeof query !== 'string' || !query.trim()) throw new BadRequestException('query is required');

    res.json(await ChatPipeline.run({ query, history: Array.isArray(history) ? history : [] }));

  }

}

import type { Request, Response } from 'express';
import { BadRequestException } from '@/config/errors';
import { ChatPipeline, type ChatPipelineInput } from '@/services/chat/chat-pipeline.service.js';
import type { TurnOutcome } from '@/services/chat/turn-outcome.interface.js';

type ChatRequest = Request<object, TurnOutcome, Partial<ChatPipelineInput> | undefined>;

/**
 * The chat microservice's only endpoint: one question plus earlier messages in, one answer out. Stateless:
 * conversations, users and history storage belong to the caller. A failed generation answers 503 so callers can retry.
 */
export class ChatController {

  static async answer(req: ChatRequest, res: Response<TurnOutcome>): Promise<void> {

    const { query, history } = req.body ?? {};

    if (typeof query !== 'string' || !query.trim()) throw new BadRequestException('query is required');

    const messages = Array.isArray(history)
      ? history.filter((m) => typeof m?.content === 'string' && ['user', 'assistant'].includes(String(m.role)))
      : [];

    const outcome = await ChatPipeline.run({ query, history: messages });

    const status = outcome.status === 'GENERATION_FAILURE' ? 503 : 200;

    res.status(status).json(outcome);

  }

}

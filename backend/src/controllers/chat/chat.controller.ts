import type { Request, Response } from 'express';
import createError from 'http-errors';
import { ChatService, type ChatInput, type TurnOutcome } from '@/services/chat/chat.service.js';

type ChatRequest = Request<object, TurnOutcome, Partial<ChatInput> | undefined>;

/**
 * The chat microservice's only endpoint: one question plus earlier messages in, one answer out. Stateless:
 * conversations, users and history storage belong to the caller. A failed generation answers 503 so callers can retry.
 */
export class ChatController {

  static async answer(req: ChatRequest, res: Response<TurnOutcome>): Promise<void> {

    const { query, history } = req.body ?? {};

    if (typeof query !== 'string' || !query.trim()) throw createError(400, 'query is required');
    if (query.length > 10_000) throw createError(400, 'query must not exceed 10000 characters');

    const messages = Array.isArray(history)
      ? history.filter((m) => typeof m?.content === 'string' && ['user', 'assistant'].includes(String(m.role)))
      : [];

    const outcome = await ChatService.run({ query, history: messages });

    const status = outcome.status === 'GENERATION_FAILURE' ? 503 : 200;

    res.status(status).json(outcome);

  }

}

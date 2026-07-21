import { Router } from 'express';
import { streamChatBodySchema, streamChatParamsSchema } from '@/dto/chat';
import { authenticate } from '@/middleware/auth';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';
import { ChatController } from '@/controllers/chat';

export const chatRoutes = (): Router => {
  const r = Router();
  r.use(authenticate());
  r.post(
    '/:conversationId/stream',
    validate({
      params: streamChatParamsSchema,
      body: streamChatBodySchema,
    }),
    asyncHandler((req, res) => ChatController.stream(req, res)),
  );

  return r;
};

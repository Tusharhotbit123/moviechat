import { Router } from 'express';
import { ConversationController } from '@/controllers/conversations';
import { authenticate } from '@/middleware/auth';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';
import {
  conversationIdSchema,
  createConversationSchema,
  listConversationSchema,
  streamChatBodySchema,
  streamChatParamsSchema,
} from '@/dto/conversations';

export const conversationRoutes = (): Router => {
  const r = Router();
  r.use(authenticate({ allowLocalE2e: true }));
  r.post(
    '/conversations',
    validate({ body: createConversationSchema }),
    asyncHandler((req, res) => ConversationController.create(req, res)),
  );
  r.get(
    '/conversations',
    validate({ query: listConversationSchema }),
    asyncHandler((req, res) => ConversationController.list(req, res)),
  );
  r.get(
    '/conversations/:id',
    validate({ params: conversationIdSchema }),
    asyncHandler((req, res) => ConversationController.get(req, res)),
  );
  r.patch(
    '/conversations/:id/archive',
    validate({ params: conversationIdSchema }),
    asyncHandler((req, res) => ConversationController.archive(req, res)),
  );
  r.delete(
    '/conversations/:id',
    validate({ params: conversationIdSchema }),
    asyncHandler((req, res) => ConversationController.remove(req, res)),
  );
  r.post(
    '/chat/:conversationId/stream',
    validate({
      params: streamChatParamsSchema,
      body: streamChatBodySchema,
    }),
    asyncHandler((req, res) => ConversationController.stream(req, res)),
  );

  return r;
};

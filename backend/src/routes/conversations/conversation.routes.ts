import { Router } from 'express';
import { ConversationController } from '@/controllers/conversations';
import { authenticate } from '@/middleware/auth';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';
import {
  conversationIdSchema,
  createConversationSchema,
  listConversationSchema,
} from '@/dto/conversations';

export const conversationRoutes = (): Router => {
  const r = Router();
  r.use(authenticate());
  r.post(
    '/',
    validate({ body: createConversationSchema }),
    asyncHandler((req, res) => ConversationController.create(req, res)),
  );
  r.get(
    '/',
    validate({ query: listConversationSchema }),
    asyncHandler((req, res) => ConversationController.list(req, res)),
  );
  r.get(
    '/:id',
    validate({ params: conversationIdSchema }),
    asyncHandler((req, res) => ConversationController.get(req, res)),
  );
  r.patch(
    '/:id/archive',
    validate({ params: conversationIdSchema }),
    asyncHandler((req, res) => ConversationController.archive(req, res)),
  );
  r.delete(
    '/:id',
    validate({ params: conversationIdSchema }),
    asyncHandler((req, res) => ConversationController.remove(req, res)),
  );

  return r;
};

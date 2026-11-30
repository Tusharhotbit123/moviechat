import { Router } from 'express';
import { ChatController } from '@/controllers/chat';

/** Express 5 passes errors from async handlers to the error handler by itself. */
export const chatRoutes = (): Router => {

  const router = Router();
  router.post('/', (req, res) => ChatController.answer(req, res));

  return router;

};

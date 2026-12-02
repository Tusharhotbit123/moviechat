import { Router } from 'express';
import { ChatController } from '@/controllers/chat';

/** Express 5 passes errors from async handlers to the error handler by itself. */
export const chatRouter = Router();

chatRouter.post('/', (req, res) => ChatController.answer(req, res));

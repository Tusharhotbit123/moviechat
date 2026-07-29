import { Router } from 'express';
import { API_PREFIX } from '@/constants';
import { authRoutes } from '@/routes/auth';
import { chatRoutes } from '@/routes/chat';
import { conversationRoutes } from '@/routes/conversations';
import { movieRoutes } from '@/routes/movies';
import { searchRoutes } from '@/routes/search';
import { userRoutes } from '@/routes/users';
import { adminRoutes } from '@/routes/admin';
import { configurePassport } from '@/services/auth';
import { debugRoutes } from '@/routes/debug';
import { env } from '@/config/env.js';

export const buildApiRouter = (): Router => {
  const root = Router();
  const api = Router();
  configurePassport();
  api.use('/auth', authRoutes());
  api.use('/users', userRoutes());
  api.use('/movies', movieRoutes());
  api.use('/conversations', conversationRoutes());
  api.use('/chat', chatRoutes());
  api.use('/search', searchRoutes());
  api.use('/admin', adminRoutes());
  root.use(API_PREFIX, api);
  if (env.NODE_ENV === 'development' && env.DEBUG_API_ENABLED)
    root.use('/api/debug', debugRoutes());

  return root;
};

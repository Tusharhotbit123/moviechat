import { Router } from 'express';
import { authRateLimit } from '@/middleware';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';
import { loginSchema, logoutSchema, refreshSchema, registerSchema } from '@/dto/auth';
import { AuthController } from '@/controllers/auth';
import { authenticate } from '@/middleware/auth';

export const authRoutes = (): Router => {
  const router = Router();
  router.post(
    '/register',
    authRateLimit,
    validate({ body: registerSchema }),
    asyncHandler((req, res) => AuthController.register(req, res)),
  );
  router.post(
    '/login',
    authRateLimit,
    validate({ body: loginSchema }),
    asyncHandler((req, res) => AuthController.login(req, res)),
  );
  router.post(
    '/refresh',
    authRateLimit,
    validate({ body: refreshSchema }),
    asyncHandler((req, res) => AuthController.refresh(req, res)),
  );
  router.post(
    '/logout',
    authenticate(),
    validate({ body: logoutSchema }),
    asyncHandler((req, res) => AuthController.logout(req, res)),
  );

  return router;
};

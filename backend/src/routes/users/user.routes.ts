import { Router } from 'express';
import { UserController } from '@/controllers/users';
import { updateUserSchema } from '@/dto/users';
import { authenticate } from '@/middleware/auth';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';

export const userRoutes = (): Router => {
  const r = Router();
  r.use(authenticate());
  r.get(
    '/me',
    asyncHandler((req, res) => UserController.profile(req, res)),
  );
  r.patch(
    '/me',
    validate({ body: updateUserSchema }),
    asyncHandler((req, res) => UserController.update(req, res)),
  );
  r.get(
    '/me/sessions',
    asyncHandler((req, res) => UserController.sessions(req, res)),
  );

  return r;
};

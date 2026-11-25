import type { RequestHandler } from 'express';
import type { RoleName } from '@prisma/client';
import passport from 'passport';
import { env, prisma } from '@/config';
import { ForbiddenException, UnauthorizedException } from '@/exceptions';

type AuthenticationOptions = Readonly<{ allowLocalE2e?: boolean }>;

export const authenticate =
  (options: AuthenticationOptions = {}): RequestHandler =>
  async (req, res, next) => {
    if (
      options.allowLocalE2e &&
      env.NODE_ENV !== 'production' &&
      req.get('x-moviechat-local-e2e') === 'true'
    ) {
      try {
        const user = await prisma.user.upsert({
          where: { email: 'local-e2e@moviechat.invalid' },
          update: { isActive: true, deletedAt: null },
          create: {
            email: 'local-e2e@moviechat.invalid',
            displayName: 'Local E2E',
            isActive: true,
          },
        });
        req.user = {
          id: user.id,
          email: user.email,
          sessionId: 'local-e2e',
          roles: ['USER'],
          permissions: [],
        };
        next();
      } catch (error) {
        next(error);
      }

      return;
    }

    passport.authenticate(
      'jwt',
      { session: false },
      (error: unknown, user: Express.User | false) => {
        if (error) return next(error);
        if (!user) return next(new UnauthorizedException());
        req.user = user;
        next();
      },
    )(req, res, next);
  };

export const authorize =
  (...roles: RoleName[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(new UnauthorizedException());
    if (!roles.some((role) => req.user?.roles.includes(role)))
      return next(new ForbiddenException('Insufficient role'));
    next();
  };

export const requirePermission =
  (...permissions: string[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(new UnauthorizedException());
    if (!permissions.every((p) => req.user?.permissions.includes(p)))
      return next(new ForbiddenException('Insufficient permission'));
    next();
  };

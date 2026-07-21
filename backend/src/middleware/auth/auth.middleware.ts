import type { RequestHandler } from 'express';
import type { RoleName } from '@prisma/client';
import passport from 'passport';
import { ForbiddenException, UnauthorizedException } from '@/exceptions';

export const authenticate = (): RequestHandler => (req, res, next) =>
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

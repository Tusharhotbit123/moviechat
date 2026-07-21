import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { ValidationException } from '@/exceptions';

export const validate =
  (schemas: { body?: ZodType; params?: ZodType; query?: ZodType }): RequestHandler =>
  (req, _res, next) => {
    for (const key of ['body', 'params', 'query'] as const) {
      const schema = schemas[key];
      if (!schema) continue;

      const parsed = schema.safeParse(req[key]);

      if (!parsed.success) return next(new ValidationException(parsed.error.flatten()));

      Object.defineProperty(req, key, {
        value: parsed.data,
        writable: true,
        configurable: true,
      });
    }
    next();
  };

import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { runWithRequestLogContext } from '@/logger/request-context.js';

export const requestId: RequestHandler = (req, res, next) => {
  const id = req.header('x-request-id') ?? randomUUID();
  req.id = id;
  res.setHeader('x-request-id', id);
  runWithRequestLogContext(
    {
      requestId: id,
      requestStartedAt: performance.now(),
      chatRequest:
        req.method === 'POST'
        && /\/chat\/[^/]+\/stream(?:[/?]|$)/u.test(req.originalUrl),
    },
    next,
  );
};

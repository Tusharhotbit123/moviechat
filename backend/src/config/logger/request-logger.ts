import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { logger } from './logger.js';
import { runWithRequestLogContext } from './request-context.js';

/** Gives each request an id, logs one line when it finishes, and scopes later logs (pipeline trace) to it. */
export const requestLogger: RequestHandler = (req, res, next) => {

  const startedAt = performance.now();
  const requestId = req.header('x-request-id') ?? randomUUID();
  res.setHeader('x-request-id', requestId);
  res.on('finish', () => logger.info(`${req.method} ${req.originalUrl} → ${res.statusCode} · ${Math.round(performance.now() - startedAt)}ms`));
  runWithRequestLogContext({ requestId, requestStartedAt: startedAt }, next);

};

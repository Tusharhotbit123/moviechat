import type { ErrorRequestHandler, RequestHandler } from 'express';
import { logger } from '@/config/logger';
import { HttpException, NotFoundException } from './http.exception.js';

export const notFound: RequestHandler = (req, _res, next) => next(new NotFoundException(`Route ${req.method} ${req.path} not found`));

/** Turns any thrown error into a JSON error response; unexpected errors are logged and hidden behind a 500. */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {

  const known = error instanceof HttpException;
  const status = known ? error.statusCode : 500;
  if (status >= 500) logger.error({ error, path: req.path }, 'Request failed');
  res.status(status).json({
    success: false,
    error: {
      code: known ? error.code : 'INTERNAL_ERROR',
      message: known ? error.message : 'Internal server error',
      ...(known && error.details !== undefined ? { details: error.details } : {}),
      requestId: res.getHeader('x-request-id'),
    },
  });

};

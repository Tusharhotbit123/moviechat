import type { ErrorRequestHandler, RequestHandler } from 'express';
import createError, { isHttpError } from 'http-errors';
import { logger } from '@/config/logger';

export const notFound: RequestHandler = (req, _res, next) => next(createError(404, `Route ${req.method} ${req.path} not found`));

/** Turns any thrown error into a JSON error response; unexpected errors are logged and hidden behind a 500. */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {

  const known = isHttpError(error) && error.expose;
  const status = known ? error.status : 500;
  const details = known ? error.details as unknown : undefined;

  // A 500 hides the real error from the caller, so the log is the only place it shows up.
  if (status >= 500) logger.error({ error, path: req.path }, 'Request failed');

  res.status(status).json({
    success: false,
    error: {
      code: known ? error.name : 'InternalServerError',
      message: known ? error.message : 'Internal server error',
      ...(details !== undefined ? { details } : {}),
      requestId: res.getHeader('x-request-id'),
    },
  });

};

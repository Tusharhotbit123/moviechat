import type { ErrorRequestHandler, RequestHandler } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { HttpException, NotFoundException } from '@/exceptions';
import { logger } from '@/logger';

export const notFound: RequestHandler = (req, _res, next) =>
  next(new NotFoundException(`Route ${req.method} ${req.path} not found`));

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  if (error instanceof MulterError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'UPLOAD_ERROR',
        message: `CSV upload failed: ${error.message}`,
        requestId: req.id,
      },
    });

    return;
  }

  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: error.flatten(),
        requestId: req.id,
      },
    });

    return;
  }
  const known = error instanceof HttpException;
  const status = known ? error.statusCode : 500;
  if (status >= 500)
    logger.error({ error, requestId: req.id, path: req.path }, 'Request failed');
  res.status(status).json({
    success: false,
    error: {
      code: known ? error.code : 'INTERNAL_ERROR',
      message: known ? error.message : 'Internal server error',
      ...(known && error.details !== undefined ? { details: error.details } : {}),
      requestId: req.id,
    },
  });
};

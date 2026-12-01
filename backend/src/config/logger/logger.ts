import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import pino from 'pino';
import { env } from '@/config/env.js';

const pretty = env.NODE_ENV === 'development' || env.LOG_PRETTY;

const stream = pretty
  ? pino.transport({ target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:standard', hideObject: true } }) as pino.DestinationStream
  : pino.destination(1);

export const logger = pino(
  {
    level: env.LOG_LEVEL,
    base: null,
    serializers: { error: pino.stdSerializers.err },
    hooks: {
      logMethod(args, method, level) {

        const fields = (typeof args[0] === 'object' && args[0] !== null ? args[0] : {}) as { pipelineTrace?: unknown; error?: unknown };
        if (env.LOG_REQUEST_CYCLE_ONLY && level < 50 && !fields.pipelineTrace) return;
        if (pretty && fields.error instanceof Error && typeof args[1] === 'string') args[1] = `${args[1]}\n${fields.error.stack}`;
        method.apply(this, args);

      },
    },
  },
  stream,
);

export const requestLogger: RequestHandler = (req, res, next) => {

  const startedAt = performance.now();
  res.setHeader('x-request-id', req.header('x-request-id') ?? randomUUID());
  res.on('finish', () => logger.info(`${req.method} ${req.originalUrl} → ${res.statusCode} · ${Math.round(performance.now() - startedAt)}ms`));
  next();

};

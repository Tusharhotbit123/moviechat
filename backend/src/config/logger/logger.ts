import pino from 'pino';
import { env } from '@/config/env.js';
import { getRequestLogContext } from './request-context.js';

const MAX_ERROR_LENGTH = 8_000;

const errorDetails = (value: unknown): string | null => {

  if (value instanceof Error) return (value.stack ?? `${value.name}: ${value.message}`).slice(0, MAX_ERROR_LENGTH);
  if (typeof value === 'string') return value.slice(0, MAX_ERROR_LENGTH);
  if (typeof value === 'object' && value !== null) {

    const candidate = value as { message?: unknown; stack?: unknown };
    if (typeof candidate.stack === 'string') return candidate.stack.slice(0, MAX_ERROR_LENGTH);
    if (typeof candidate.message === 'string') return candidate.message.slice(0, MAX_ERROR_LENGTH);

  }

  return value === undefined ? null : String(value).slice(0, MAX_ERROR_LENGTH);

};

const prettyConsoleStream = (): pino.DestinationStream => {

  const stream: unknown = pino.transport({
    target: 'pino-pretty',
    options: {
      colorize: true,
      colorizeObjects: false,
      translateTime: 'SYS:standard',
      ignore: 'pid,hostname,service,environment,requestId,pipelineTrace,traceStage',
      hideObject: true,
      singleLine: false,
      errorLikeObjectKeys: ['error', 'err'],
    },
  });

  return stream as pino.DestinationStream;

};

const consoleStream: pino.DestinationStream
  = env.NODE_ENV === 'development' || env.LOG_PRETTY ? prettyConsoleStream() : pino.destination(1);

const options: pino.LoggerOptions = {
  level: env.LOG_LEVEL,
  base: {
    service: 'moviechat-backend',
    environment: env.NODE_ENV,
  },
  mixin: () => {

    const context = getRequestLogContext();

    return context ? { requestId: context.requestId } : {};

  },
  redact: [
    'req.headers.authorization',
    'password',
    'token',
    'refreshToken',
    '*.passwordHash',
    '*.apiKey',
    '*.secret',
    '*.embedding',
    '*.embeddings',
    '*.vector',
    '*.vectors',
    '*.systemPrompt',
    '*.userPrompt',
  ],
  serializers: {
    error: pino.stdSerializers.err,
    err: pino.stdSerializers.err,
  },
  hooks: {
    logMethod(args, method, level) {

      if (env.LOG_REQUEST_CYCLE_ONLY && level < 50) {

        const fields = args[0];
        if (
          typeof fields !== 'object'
          || fields === null
          || !('pipelineTrace' in fields)
        )
          return;

      }

      if (level >= 50) {

        const fields = args[0];
        if (typeof fields === 'object' && fields !== null) {

          const record = fields as { error?: unknown; err?: unknown };
          const details = errorDetails(record.error ?? record.err);
          if (details) {

            const summary = typeof args[1] === 'string' ? args[1] : 'Application error';
            if (!summary.includes(details))
              args[1] = `${summary}\n${details
                .split('\n')
                .map((line) => `  ${line}`)
                .join('\n')}`;

          }

        }

      }
      method.apply(this, args);

    },
  },
};

export const logger = pino(options, consoleStream);

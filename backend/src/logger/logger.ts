import pino from 'pino';
import { env } from '@/config/env.js';
import { chatRequestLogStream } from './chat-request-log-stream.js';
import { getRequestLogContext } from './request-context.js';

const prettyConsoleStream = (): pino.DestinationStream => {
  const stream: unknown = pino.transport({
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'SYS:HH:MM:ss',
      ignore: 'pid,hostname,service,environment',
      singleLine: true,
      errorLikeObjectKeys: ['error', 'err'],
    },
  });

  return stream as pino.DestinationStream;
};

const consoleStream: pino.DestinationStream = env.NODE_ENV === 'development'
  ? prettyConsoleStream()
  : pino.destination(1);

const options: pino.LoggerOptions = {
  level: env.LOG_LEVEL,
  base: { service: 'moviechat-backend', environment: env.NODE_ENV },
  mixin: () => {
    const context = getRequestLogContext();

    return context
      ? {
          requestId: context.requestId,
          ...(context.chatRequest ? { chatRequest: true } : {}),
        }
      : {};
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
};

export const logger = env.LOG_FILE_ENABLED
  ? pino(
      options,
      pino.multistream([
        { stream: consoleStream },
        { stream: chatRequestLogStream(env.LOG_FILE_PATH) },
      ]),
    )
  : pino(options, consoleStream);

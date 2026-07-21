import pino from 'pino';
import { env } from '@/config/env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'moviechat-backend', environment: env.NODE_ENV },
  ...(env.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss',
            ignore: 'pid,hostname,service,environment,requestId',
            singleLine: true,
            errorLikeObjectKeys: ['error', 'err'],
          },
        },
      }
    : {}),
  redact: [
    'req.headers.authorization',
    'password',
    'token',
    'refreshToken',
    '*.passwordHash',
  ],
});

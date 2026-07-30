import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import passport from 'passport';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env } from '@/config/env.js';
import { prisma, redis } from '@/config';
import { logger } from '@/logger';
import { requestId } from '@/middleware';
import { globalRateLimit } from '@/middleware';
import { errorHandler, notFound } from '@/middleware';
import { buildApiRouter } from '@/routes';
import { openApiDocument } from '@/routes/openapi.js';

export const createApp = () => {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestId);

  app.use(
    pinoHttp({
      logger,
      autoLogging: env.LOG_REQUEST_CYCLE_ONLY
        ? false
        : {
            ignore: (req) => req.url === '/health/live' || req.url === '/health/ready',
          },
      customProps: (req) => ({ requestId: req.id }),
      serializers: {
        req: (request: unknown) => {
          const value = request as { method?: unknown; url?: unknown };

          return {
            method: typeof value.method === 'string' ? value.method : undefined,
            url: typeof value.url === 'string' ? value.url : undefined,
          };
        },
        res: (response: unknown) => {
          const value = response as { statusCode?: unknown };

          return {
            statusCode:
              typeof value.statusCode === 'number' ? value.statusCode : undefined,
          };
        },
      },
      customSuccessMessage: (req, res, responseTime) =>
        `${req.method} ${req.url} → ${res.statusCode} · ${Math.round(responseTime)}ms`,
      customErrorMessage: (req, res) =>
        `${req.method} ${req.url} → ${res.statusCode} · request failed`,
    }),
  );

  app.use(helmet());

  app.use(
    cors({
      origin: env.CORS_ORIGINS.split(',').map((x) => x.trim()),
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(globalRateLimit);
  app.use(passport.initialize());
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    try {
      await Promise.all([prisma.$queryRaw`SELECT 1`, redis.ping()]);
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));

  app.use(buildApiRouter());

  app.use(notFound);

  app.use(errorHandler);

  return app;
};

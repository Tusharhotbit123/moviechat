import { Router } from 'express';
import { DebugController } from '@/controllers/debug';
import {
  debugContextSchema,
  debugGenerateSchema,
  debugPostprocessSchema,
  debugPromptSchema,
  debugQuerySchema,
  debugRetrieveSchema,
} from '@/dto/debug';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';

export const debugRoutes = (): Router => {
  const router = Router();

  router.post(
    '/preprocess',
    validate({ body: debugQuerySchema }),
    asyncHandler((req, res) => DebugController.preprocess(req, res)),
  );
  router.post(
    '/analyze',
    validate({ body: debugQuerySchema }),
    asyncHandler((req, res) => DebugController.analyze(req, res)),
  );
  router.post(
    '/retrieve',
    validate({ body: debugRetrieveSchema }),
    asyncHandler((req, res) => DebugController.retrieve(req, res)),
  );
  router.post(
    '/context',
    validate({ body: debugContextSchema }),
    asyncHandler((req, res) => DebugController.context(req, res)),
  );
  router.post(
    '/prompt',
    validate({ body: debugPromptSchema }),
    asyncHandler((req, res) => DebugController.prompt(req, res)),
  );
  router.post(
    '/generate',
    validate({ body: debugGenerateSchema }),
    asyncHandler((req, res) => DebugController.generate(req, res)),
  );
  router.post(
    '/postprocess',
    validate({ body: debugPostprocessSchema }),
    asyncHandler((req, res) => DebugController.postprocess(req, res)),
  );

  return router;
};

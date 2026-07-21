import { Router } from 'express';
import { SearchController } from '@/controllers/search';
import { searchQuerySchema } from '@/dto/search';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';

export const searchRoutes = (): Router => {
  const router = Router();
  router.get(
    '/',
    validate({ query: searchQuerySchema }),
    asyncHandler((req, res) => SearchController.search(req, res)),
  );

  return router;
};

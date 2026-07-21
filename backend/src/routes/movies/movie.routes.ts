import { Router } from 'express';
import { MovieController } from '@/controllers/movies';
import {
  genresSchema,
  movieResourceSchema,
  movieSearchSchema,
  personIdSchema,
  popularSchema,
  trendingSchema,
  topRatedSchema,
  upcomingSchema,
} from '@/dto/movies';
import { validate } from '@/middleware';
import { asyncHandler } from '@/utils';

export const movieRoutes = (): Router => {
  const router = Router();

  router.get(
    '/search',
    validate({ query: movieSearchSchema }),
    asyncHandler((req, res) => MovieController.search(req, res)),
  );
  router.get(
    '/trending',
    validate({ query: trendingSchema }),
    asyncHandler((req, res) => MovieController.trending(req, res)),
  );
  router.get(
    '/popular',
    validate({ query: popularSchema }),
    asyncHandler((req, res) => MovieController.popular(req, res)),
  );
  router.get(
    '/upcoming',
    validate({ query: upcomingSchema }),
    asyncHandler((req, res) => MovieController.upcoming(req, res)),
  );
  router.get(
    '/top-rated',
    validate({ query: topRatedSchema }),
    asyncHandler((req, res) => MovieController.topRated(req, res)),
  );
  router.get(
    '/genres',
    validate({ query: genresSchema }),
    asyncHandler((req, res) => MovieController.genres(req, res)),
  );
  router.get(
    '/person/:id',
    validate({ params: personIdSchema }),
    asyncHandler((req, res) => MovieController.person(req, res)),
  );
  router.get(
    '/:type/:id',
    validate({ params: movieResourceSchema }),
    asyncHandler((req, res) => MovieController.details(req, res)),
  );
  router.get(
    '/:type/:id/recommendations',
    validate({ params: movieResourceSchema }),
    asyncHandler((req, res) => MovieController.recommendations(req, res)),
  );

  return router;
};

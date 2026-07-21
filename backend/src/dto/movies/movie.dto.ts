import { z } from 'zod';

const pageSchema = z.coerce.number().int().min(1).max(500).default(1);
const mediaTypeSchema = z.enum(['movie', 'tv']);

export const movieSearchSchema = z.object({
  q: z.string().trim().min(1).max(200),
  page: pageSchema,
});
export const trendingSchema = z.object({
  window: z.enum(['day', 'week']).default('day'),
});
export const popularSchema = z.object({
  type: mediaTypeSchema.default('movie'),
  page: pageSchema,
});
export const topRatedSchema = popularSchema;
export const upcomingSchema = z.object({ page: pageSchema });
export const genresSchema = z.object({ type: mediaTypeSchema.default('movie') });
export const personIdSchema = z.object({ id: z.coerce.number().int().positive() });
export const movieResourceSchema = z.object({
  type: mediaTypeSchema,
  id: z.coerce.number().int().positive(),
});

export type MovieSearchDto = z.infer<typeof movieSearchSchema>;
export type TrendingDto = z.infer<typeof trendingSchema>;
export type PopularDto = z.infer<typeof popularSchema>;
export type TopRatedDto = z.infer<typeof topRatedSchema>;
export type UpcomingDto = z.infer<typeof upcomingSchema>;
export type GenresDto = z.infer<typeof genresSchema>;
export type PersonIdDto = z.infer<typeof personIdSchema>;
export type MovieResourceDto = z.infer<typeof movieResourceSchema>;

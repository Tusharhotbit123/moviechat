import { z } from 'zod';

export const queryCapabilitySchema = z.enum([
  'GENERAL_CHAT',
  'MOVIE_KNOWLEDGE',
  'RECOMMENDATIONS',
  'COMPARISON',
  'DISCOVERY',
  'META',
]);

export const queryRouteSchema = z.object({
  capability: queryCapabilitySchema,
  confidence: z.number().min(0).max(1),
}).strict();

export type QueryCapability = z.infer<typeof queryCapabilitySchema>;
export type QueryRoute = z.infer<typeof queryRouteSchema>;

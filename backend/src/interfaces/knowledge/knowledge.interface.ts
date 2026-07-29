import { z } from 'zod';
import { answerTypeSchema } from '@/interfaces/answers';
import { movieQueryIrSchema } from '@/interfaces/query-understanding';

export const knowledgeSectionSchema = z.enum([
  'METADATA',
  'PLOT',
  'DETAILED_SUMMARY',
  'ENDING',
  'CHARACTERS',
  'CAST',
  'CREW',
  'PRODUCTION',
  'BEHIND_THE_SCENES',
  'BUDGET',
  'BOX_OFFICE',
  'AWARDS',
  'CRITICAL_RECEPTION',
  'THEMES',
  'GENRES',
  'RATINGS',
  'TRIVIA',
  'QUOTES',
  'SOUNDTRACK',
  'FILMING_LOCATIONS',
  'TIMELINE',
  'SIMILAR_MOVIES',
  'RECOMMENDATION_GRAPH',
  'FRANCHISE',
  'RELEASE_INFORMATION',
]);

export const knowledgeMethodSchema = z.enum(['STRUCTURED', 'VECTOR', 'GRAPH']);

export const knowledgeRouteSchema = z.object({
  section: knowledgeSectionSchema,
  method: knowledgeMethodSchema,
  priority: z.number().int().min(1).max(100),
  required: z.boolean(),
}).strict();

export const knowledgeRetrievalPlanSchema = z.object({
  answerType: answerTypeSchema,
  movieQueryIr: movieQueryIrSchema,
  routes: z.array(knowledgeRouteSchema).min(1),
  reuseProfile: z.boolean(),
}).strict();

export const knowledgeItemSchema = z.object({
  movieId: z.string().min(1),
  section: knowledgeSectionSchema,
  content: z.string().min(1),
  confidence: z.number().min(0).max(1),
  source: z.string().min(1),
  lastUpdated: z.string().datetime(),
  score: z.number().min(0).max(1).optional(),
  importance: z.number().min(0).max(1).optional(),
}).strict();

export const movieProfileSchema = z.object({
  movieId: z.string().min(1),
  title: z.string().min(1),
  movie: z.record(z.unknown()),
  metadata: z.record(z.unknown()),
  sections: z.record(z.array(knowledgeItemSchema)),
  recommendations: z.array(z.record(z.unknown())),
  loadedSections: z.array(knowledgeSectionSchema),
  lastUpdated: z.string().datetime(),
}).strict();

export type KnowledgeSection = z.infer<typeof knowledgeSectionSchema>;
export type KnowledgeMethod = z.infer<typeof knowledgeMethodSchema>;
export type KnowledgeRoute = z.infer<typeof knowledgeRouteSchema>;
export type KnowledgeRetrievalPlan = z.infer<typeof knowledgeRetrievalPlanSchema>;
export type KnowledgeItem = z.infer<typeof knowledgeItemSchema>;
export type MovieProfile = z.infer<typeof movieProfileSchema>;

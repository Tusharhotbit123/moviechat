import { z } from 'zod';
import { linkedEntitySchema } from './movie-query-ir.interface.js';

export const contextDependencySchema = z.enum([
  'INDEPENDENT',
  'FOLLOW_UP',
  'TOPIC_SHIFT',
  'REFERENCE_OVERRIDE',
  'CLARIFICATION',
]);

export const resolvedContextTopicSchema = z.enum([
  'MOVIE',
  'FRANCHISE',
  'PERSON',
  'GENRE',
  'COMPARISON',
  'RECOMMENDATION',
  'GENERAL_CHAT',
]);

export const activeContextSchema = z.object({
  currentMovie: z.string().nullable(),
  currentMovies: z.array(z.string()),
  currentFranchise: z.string().nullable(),
  currentPeople: z.array(z.string()),
  currentRecommendationList: z.array(z.string()),
  currentComparison: z.array(z.string()),
  currentGenre: z.string().nullable(),
  currentTopic: resolvedContextTopicSchema,
  previousSemanticFrame: z.record(z.unknown()).nullable(),
  currentLinkedEntities: z.array(linkedEntitySchema).optional(),
}).strict();

export const contextResolutionSchema = z.object({
  originalQuery: z.string(),
  dependency: contextDependencySchema,
  resolvedEntities: z.array(z.string()),
  resolvedPronouns: z.record(z.string()),
  unresolvedReferences: z.array(z.string()).optional(),
  activeContext: activeContextSchema,
  rewrittenQuery: z.string().min(1),
  confidence: z.number().min(0).max(1),
}).strict();

export type ContextDependency = z.infer<typeof contextDependencySchema>;
export type ActiveContext = z.infer<typeof activeContextSchema>;
export type ContextResolution = z.infer<typeof contextResolutionSchema>;

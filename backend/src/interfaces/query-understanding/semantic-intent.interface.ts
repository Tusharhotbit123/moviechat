import { z } from 'zod';
import {
  movieQueryEntitySchema,
  movieQueryRelationshipSchema,
} from './movie-query-ir.interface.js';
import { activeContextSchema } from './context-resolution.interface.js';
import { linkedEntitySchema } from './entity-linking.interface.js';

export const semanticTaskSchema = z.enum([
  'SUMMARY',
  'PLOT',
  'ENDING',
  'THEMES',
  'FACT_LOOKUP',
  'FACT_COLLECTION',
  'CAST_LOOKUP',
  'DIRECTOR_LOOKUP',
  'CHARACTER_LOOKUP',
  'FILMOGRAPHY',
  'CREW_LOOKUP',
  'AWARDS',
  'BOX_OFFICE',
  'BUDGET',
  'TRIVIA',
  'TIMELINE',
  'RECOMMENDATION',
  'LIST_RECOMMENDATION',
  'SIMILAR_MOVIES',
  'RANKING',
  'DISCOVERY',
  'COMPARISON',
  'SEARCH',
  'FILTER',
  'GENERAL_CHAT',
  'META',
  'EXPLANATION',
  'WHY_QUESTION',
  'HOW_QUESTION',
  'ANALYSIS',
  'OPINION',
  'CLARIFICATION',
]);

export const propertyTypeSchema = z.enum([
  'BUDGET',
  'BOX_OFFICE',
  'RUNTIME',
  'RELEASE_DATE',
  'DIRECTOR',
  'WRITER',
  'CAST',
  'CREW',
  'MUSIC',
  'AWARDS',
  'PLOT',
  'ENDING',
  'RECEPTION',
  'FILMING',
  'PRODUCTION',
  'MARKETING',
  'LEGACY',
  'RATING',
  'LANGUAGE',
  'COUNTRY',
  'TRIVIA',
  'TIMELINE',
  'CHARACTER',
  'FILMOGRAPHY',
]);

export const sectionTypeSchema = z.enum([
  'LEAD',
  'PLOT',
  'CAST',
  'PRODUCTION',
  'DEVELOPMENT',
  'FILMING',
  'MARKETING',
  'RELEASE',
  'RECEPTION',
  'CRITICAL_RESPONSE',
  'BOX_OFFICE',
  'AWARDS',
  'LEGACY',
  'SOUNDTRACK',
  'SCIENTIFIC_ACCURACY',
  'THEMES',
  'ENDING',
]);

const semanticConstraintValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.object({
    gt: z.number().optional(),
    gte: z.number().optional(),
    lt: z.number().optional(),
    lte: z.number().optional(),
  }).strict(),
]);

export const semanticIntentSchema = z.object({
  task: semanticTaskSchema,
  properties: z.array(propertyTypeSchema),
  section: sectionTypeSchema.nullable(),
  constraints: z.record(semanticConstraintValueSchema),
  relationships: z.array(movieQueryRelationshipSchema),
  confidence: z.number().min(0).max(1),
}).strict();

export const semanticIntentInputSchema = z.object({
  originalQuery: z.string(),
  resolvedQuery: z.string(),
  conversationContext: activeContextSchema,
  linkedEntities: z.array(linkedEntitySchema).default([]),
  linkedRelationships: z.array(movieQueryRelationshipSchema).default([]),
  extractedEntities: z.array(movieQueryEntitySchema).optional(),
}).strict();

export type SemanticTask = z.infer<typeof semanticTaskSchema>;
export type PropertyType = z.infer<typeof propertyTypeSchema>;
export type SectionType = z.infer<typeof sectionTypeSchema>;
export type SemanticIntent = z.infer<typeof semanticIntentSchema>;
export type SemanticIntentInput = z.input<typeof semanticIntentInputSchema>;

import { z } from 'zod';

export const movieQueryTaskSchema = z.enum([
  'GENERAL_CHAT',
  'MOVIE_FACT',
  'ENTITY_LOOKUP',
  'PROPERTY_LOOKUP',
  'SECTION_QUERY',
  'RECOMMENDATION',
  'LIST_RECOMMENDATION',
  'SIMILAR_MOVIES',
  'DISCOVERY',
  'COMPARISON',
  'RANKING',
  'EXPLANATION',
  'WHY_QUESTION',
  'HOW_QUESTION',
  'OPINION',
  'SUMMARY',
  'CLARIFICATION',
  'ANALYSIS',
]);

export const movieEntityTypeSchema = z.enum([
  'MOVIE',
  'PERSON',
  'ACTOR',
  'DIRECTOR',
  'WRITER',
  'COMPOSER',
  'PRODUCER',
  'STUDIO',
  'PRODUCTION_COMPANY',
  'FRANCHISE',
  'AWARD',
  'GENRE',
  'LANGUAGE',
  'COUNTRY',
  'CHARACTER',
]);

export const movieQueryEntitySchema = z.object({
  type: movieEntityTypeSchema,
  value: z.string().min(1),
  normalizedValue: z.string().min(1),
  confidence: z.number().min(0).max(1),
  resolvedId: z.string().min(1).optional(),
}).strict();

export const linkedEntitySchema = z.object({
  id: z.string().min(1),
  type: movieEntityTypeSchema,
  title: z.string().min(1),
  aliases: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  metadata: z.record(z.unknown()).optional(),
}).strict();

export const movieQueryRelationshipSchema = z.object({
  subject: z.string().min(1),
  relation: z.enum([
    'directed_by',
    'written_by',
    'produced_by',
    'stars',
    'belongs_to_genre',
    'part_of_franchise',
    'won_award',
    'composed_by',
    'distributed_by',
    'similar_to',
    'after',
    'before',
    'portrayed_by',
    'sequel_of',
    'prequel_of',
  ]),
  object: z.string().min(1),
  confidence: z.number().min(0).max(1),
}).strict();

const scalarConstraintSchema = z.union([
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

export const movieQueryIrSchema = z.object({
  task: movieQueryTaskSchema,
  primaryEntity: movieQueryEntitySchema.nullable(),
  secondaryEntities: z.array(movieQueryEntitySchema),
  property: z.string().nullable(),
  properties: z.array(z.string()).optional(),
  section: z.string().nullable(),
  constraints: z.record(scalarConstraintSchema),
  relationships: z.array(movieQueryRelationshipSchema),
  conversation: z.object({
    dependency: z.enum([
      'INDEPENDENT',
      'FOLLOW_UP',
      'CLARIFICATION',
      'TOPIC_SHIFT',
      'REFERENCE_OVERRIDE',
    ]),
    resolvedReferences: z.array(z.string()),
  }).strict(),
  confidence: z.number().min(0).max(1),
  originalQuery: z.string(),
  normalizedQuery: z.string(),
  linkedEntities: z.array(linkedEntitySchema).optional(),
  anchorMovie: z.object({
    id: z.string().min(1),
    title: z.string().min(1),
  }).strict().nullable().optional(),
}).strict();

export type MovieQueryTask = z.infer<typeof movieQueryTaskSchema>;
export type MovieEntityType = z.infer<typeof movieEntityTypeSchema>;
export type MovieQueryEntity = z.infer<typeof movieQueryEntitySchema>;
export type MovieQueryRelationship = z.infer<typeof movieQueryRelationshipSchema>;
export type MovieQueryIR = z.infer<typeof movieQueryIrSchema>;

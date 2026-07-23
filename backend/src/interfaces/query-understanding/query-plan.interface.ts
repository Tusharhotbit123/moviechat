import { z } from 'zod';

export enum Intent {
  GENERAL_CHAT = 'GENERAL_CHAT',
  MOVIE_FACT = 'MOVIE_FACT',
  SECTION_QUERY = 'SECTION_QUERY',
  COMPARISON = 'COMPARISON',
  RECOMMENDATION = 'RECOMMENDATION',
  DISCOVERY = 'DISCOVERY',
  CLARIFICATION = 'CLARIFICATION',
}

export const INTENT_LABELS = Object.freeze(Object.values(Intent));

export const retrievalStrategySchema = z.enum([
  'NONE',
  'HYBRID',
  'SECTION',
  'COMPARISON',
  'CATALOG',
  'AGGREGATE',
]);

const metadataRangeSchema = z
  .object({
    gt: z.number().optional(),
    gte: z.number().optional(),
    lt: z.number().optional(),
    lte: z.number().optional(),
  })
  .strict()
  .refine((range) => Object.values(range).some((value) => value !== undefined), {
    message: 'A metadata range requires at least one bound',
  });

const metadataTextSchema = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);
const metadataNumberSchema = z.union([z.number(), metadataRangeSchema]);

export const operationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('VECTOR_SEARCH') }).strict(),
  z.object({ type: z.literal('ENTITY_LOOKUP'), entity: z.string().min(1) }).strict(),
  z.object({ type: z.literal('CATALOG_SCAN') }).strict(),
  z
    .object({
      type: z.literal('METADATA_FILTER'),
      genre: metadataTextSchema.optional(),
      language: metadataTextSchema.optional(),
      year: metadataNumberSchema.optional(),
      runtime: metadataNumberSchema.optional(),
      director: metadataTextSchema.optional(),
      actor: metadataTextSchema.optional(),
      country: metadataTextSchema.optional(),
      certification: metadataTextSchema.optional(),
      award: metadataTextSchema.optional(),
      collection: metadataTextSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('SORT'),
      field: z.enum(['rating', 'release_date', 'runtime', 'popularity', 'title']),
      direction: z.enum(['asc', 'desc']),
    })
    .strict(),
  z.object({ type: z.literal('LIMIT'), limit: z.number().int().positive() }).strict(),
  z.object({ type: z.literal('COUNT') }).strict(),
  z
    .object({
      type: z.literal('GROUP_BY'),
      field: z.enum([
        'decade',
        'genre',
        'language',
        'year',
        'director',
        'country',
        'certification',
      ]),
    })
    .strict(),
]);

export const executionPlanSchema = z
  .object({ operations: z.array(operationSchema).max(30) })
  .strict();

export const queryPlanSchema = z
  .object({
    intent: z.nativeEnum(Intent),
    entities: z.array(z.string().min(1)).max(20),
    section: z.string().min(1).nullable(),
    filters: z.record(
      z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]),
    ),
    retrievalStrategy: retrievalStrategySchema,
    needsClarification: z.boolean(),
    rewrittenQuery: z.string().min(1),
    executionPlan: executionPlanSchema,
  })
  .strict()
  .superRefine((plan, context) => {
    const shouldClarify = plan.intent === Intent.CLARIFICATION;
    if (plan.needsClarification !== shouldClarify)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['needsClarification'],
        message: 'needsClarification must be true only for CLARIFICATION intent',
      });
    const validStrategies: Record<Intent, RetrievalStrategy[]> = {
      [Intent.GENERAL_CHAT]: ['NONE'],
      [Intent.MOVIE_FACT]: ['HYBRID'],
      [Intent.DISCOVERY]: ['CATALOG', 'AGGREGATE', 'HYBRID'],
      [Intent.COMPARISON]: ['COMPARISON'],
      [Intent.RECOMMENDATION]: ['CATALOG'],
      [Intent.SECTION_QUERY]: ['SECTION'],
      [Intent.CLARIFICATION]: ['NONE'],
    };
    if (!validStrategies[plan.intent].includes(plan.retrievalStrategy))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retrievalStrategy'],
        message: `retrievalStrategy is invalid for ${plan.intent}`,
      });
    const operations = plan.executionPlan.operations;
    const hasVectorSearch = operations.some(({ type }) => type === 'VECTOR_SEARCH');
    const hasCatalogScan = operations.some(({ type }) => type === 'CATALOG_SCAN');
    operations.forEach((operation, index) => {
      if (
        operation.type === 'METADATA_FILTER' &&
        !Object.keys(operation).some((key) => key !== 'type')
      )
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['executionPlan', 'operations', index],
          message: 'METADATA_FILTER requires at least one filter',
        });
    });
    const hasMetadataFilter = operations.some(({ type }) => type === 'METADATA_FILTER');
    const firstVectorIndex = operations.findIndex(({ type }) => type === 'VECTOR_SEARCH');
    const entityScopedIntent = [
      Intent.MOVIE_FACT,
      Intent.SECTION_QUERY,
      Intent.COMPARISON,
    ].includes(plan.intent);
    if (hasVectorSearch && entityScopedIntent) {
      const resolvedBeforeVector = new Set(operations
        .slice(0, firstVectorIndex)
        .filter((operation): operation is Extract<Operation, { type: 'ENTITY_LOOKUP' }> =>
          operation.type === 'ENTITY_LOOKUP')
        .map(({ entity }) => entity.toLocaleLowerCase()));
      const unresolved = plan.entities.filter((entity) =>
        !resolvedBeforeVector.has(entity.toLocaleLowerCase()));
      if (unresolved.length)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['executionPlan', 'operations'],
          message: `VECTOR_SEARCH requires ENTITY_LOOKUP before it for: ${unresolved.join(', ')}`,
        });
    }
    if (hasCatalogScan && hasVectorSearch)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['executionPlan', 'operations'],
        message: 'Catalog scans cannot use VECTOR_SEARCH',
      });
    if (plan.intent === Intent.DISCOVERY && hasVectorSearch && !hasMetadataFilter)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['executionPlan', 'operations'],
        message: 'Semantic discovery requires METADATA_FILTER before VECTOR_SEARCH',
      });
  });

export type QueryPlan = z.infer<typeof queryPlanSchema>;
export type RetrievalStrategy = z.infer<typeof retrievalStrategySchema>;
export type Operation = z.infer<typeof operationSchema>;
export type ExecutionPlan = z.infer<typeof executionPlanSchema>;

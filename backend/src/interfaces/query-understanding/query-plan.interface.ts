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
      title: metadataTextSchema.optional(),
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

export const QUERY_PLAN_SECTIONS = [
  'summary', 'overview', 'synopsis', 'ending', 'plot', 'story', 'cast', 'actors',
  'characters', 'character', 'awards', 'ratings', 'box office', 'soundtrack',
  'score', 'music', 'composer', 'reviews', 'reception', 'production', 'release',
  'theme', 'themes', 'meaning', 'quality', 'director', 'legacy',
] as const;

export const queryPlanShapeSchema = z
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
  .strict();

export const queryPlanSchema = queryPlanShapeSchema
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
      [Intent.RECOMMENDATION]: ['CATALOG', 'HYBRID'],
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
    const noExecution = plan.intent === Intent.GENERAL_CHAT
      || plan.intent === Intent.CLARIFICATION;
    if (noExecution && operations.length)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['executionPlan', 'operations'],
        message: `${plan.intent} cannot contain executable operations`,
      });
    const retrievalIntent = !noExecution;
    if (retrievalIntent && !operations.length)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['executionPlan', 'operations'],
        message: `${plan.intent} requires executable operations`,
      });
    if (plan.intent === Intent.GENERAL_CHAT
      && (plan.entities.length || plan.section !== null || Object.keys(plan.filters).length))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message: 'GENERAL_CHAT cannot contain entities, section, or filters',
      });
    if (plan.intent === Intent.COMPARISON
      && new Set(plan.entities.map((entity) => entity.trim().toLocaleLowerCase())).size < 2)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['entities'],
        message: 'COMPARISON requires at least two unique entities',
      });
    if (plan.intent === Intent.SECTION_QUERY
      && (!plan.section || !QUERY_PLAN_SECTIONS.includes(plan.section.toLocaleLowerCase() as typeof QUERY_PLAN_SECTIONS[number])))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['section'],
        message: 'SECTION_QUERY requires a supported evidence section',
      });
    if (plan.intent !== Intent.SECTION_QUERY && plan.section !== null)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['section'],
        message: `${plan.intent} cannot contain a section`,
      });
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
    const vectorCount = operations.filter(({ type }) => type === 'VECTOR_SEARCH').length;
    if (vectorCount > 1)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['executionPlan', 'operations'],
        message: 'Only one VECTOR_SEARCH operation is allowed',
      });
    const entityScopedIntent = [
      Intent.MOVIE_FACT,
      Intent.SECTION_QUERY,
      Intent.COMPARISON,
    ].includes(plan.intent);
    if (entityScopedIntent) {
      const lookups = operations
        .filter((operation): operation is Extract<Operation, { type: 'ENTITY_LOOKUP' }> =>
          operation.type === 'ENTITY_LOOKUP')
        .map(({ entity }) => entity.trim().toLocaleLowerCase());
      const declared = plan.entities.map((entity) => entity.trim().toLocaleLowerCase());
      const lookupSet = new Set(lookups);
      const declaredSet = new Set(declared);
      const missing = [...declaredSet].filter((entity) => !lookupSet.has(entity));
      const extra = [...lookupSet].filter((entity) => !declaredSet.has(entity));
      if (lookups.length !== lookupSet.size
        || lookupSet.size !== declaredSet.size
        || [...declaredSet].some((entity) => !lookupSet.has(entity)))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['executionPlan', 'operations'],
          message: `Entity-scoped plans require exactly one ENTITY_LOOKUP per declared entity${
            missing.length ? `; missing: ${missing.join(', ')}` : ''
          }${extra.length ? `; extra: ${extra.join(', ')}` : ''}`,
        });
      if (hasVectorSearch && operations.some((operation, index) =>
        operation.type === 'ENTITY_LOOKUP' && index > firstVectorIndex))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['executionPlan', 'operations'],
          message: 'All ENTITY_LOOKUP operations must precede VECTOR_SEARCH',
        });
      if (!hasVectorSearch)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['executionPlan', 'operations'],
          message: `${plan.intent} requires VECTOR_SEARCH`,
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
    if (plan.retrievalStrategy === 'NONE' && operations.length)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retrievalStrategy'],
        message: 'NONE retrieval strategy requires an empty execution plan',
      });
    if (['SECTION', 'HYBRID', 'COMPARISON'].includes(plan.retrievalStrategy)
      && !hasVectorSearch)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retrievalStrategy'],
        message: `${plan.retrievalStrategy} retrieval strategy requires VECTOR_SEARCH`,
      });
    if (plan.retrievalStrategy === 'CATALOG' && hasVectorSearch)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retrievalStrategy'],
        message: 'CATALOG retrieval strategy cannot contain VECTOR_SEARCH',
      });
    const operationFilters: Record<string, unknown> = {};
    for (const operation of operations) {
      if (operation.type !== 'METADATA_FILTER') continue;
      const filters = Object.fromEntries(
        Object.entries(operation).filter(([key]) => key !== 'type'),
      );
      Object.assign(operationFilters, filters);
    }
    if (JSON.stringify(plan.filters) !== JSON.stringify(operationFilters))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['filters'],
        message: 'filters must match METADATA_FILTER operations',
      });
    const scopeProducing = new Set<Operation['type']>([
      'ENTITY_LOOKUP', 'CATALOG_SCAN', 'METADATA_FILTER',
    ]);
    let hasScope = false;
    operations.forEach((operation, index) => {
      if (scopeProducing.has(operation.type)) hasScope = true;
      if (['SORT', 'LIMIT', 'COUNT', 'GROUP_BY'].includes(operation.type) && !hasScope)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['executionPlan', 'operations', index],
          message: `${operation.type} requires a preceding scope-producing operation`,
        });
    });
  });

export type QueryPlan = z.infer<typeof queryPlanSchema>;
export type RetrievalStrategy = z.infer<typeof retrievalStrategySchema>;
export type Operation = z.infer<typeof operationSchema>;
export type ExecutionPlan = z.infer<typeof executionPlanSchema>;

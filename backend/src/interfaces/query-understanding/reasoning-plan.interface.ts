import { z } from 'zod';
import { activeContextSchema } from './context-resolution.interface.js';
import {
  movieQueryEntitySchema,
  movieQueryIrSchema,
} from './movie-query-ir.interface.js';

export const reasoningGoalSchema = z.enum([
  'EXPLAIN',
  'RECOMMEND',
  'COMPARE',
  'RANK',
  'DISCUSS',
  'FOLLOW_UP',
  'SEARCH',
  'FACT_LOOKUP',
]);

export const reasoningTypeSchema = z.enum([
  'DIRECT',
  'ANALYTICAL',
  'COMPARATIVE',
  'RECOMMENDATION',
  'CONVERSATIONAL',
]);

export const answerStyleSchema = z.enum([
  'SHORT',
  'DETAILED',
  'COMPARISON',
  'RANKING',
  'DISCUSSION',
]);

export const reasoningExecutorSchema = z.enum([
  'MovieExplanationExecutor',
  'RecommendationExecutor',
  'ComparisonExecutor',
  'CastExecutor',
  'DirectorExecutor',
  'TriviaExecutor',
  'TimelineExecutor',
  'SearchExecutor',
  'MetadataExecutor',
  'GraphExecutor',
]);

export const reasoningRetrievalStrategySchema = z.enum([
  'NONE',
  'METADATA',
  'VECTOR',
  'HYBRID',
  'GRAPH',
  'CATALOG',
]);

export const reasoningPlanSchema = z.object({
  goal: reasoningGoalSchema,
  reasoningType: reasoningTypeSchema,
  confidence: z.number().min(0).max(1),
  requiresRetrieval: z.boolean(),
  requiresReasoning: z.boolean(),
  answerStyle: answerStyleSchema,
  reasoningSteps: z.array(z.string().min(1)).max(12),
  requiredKnowledge: z.array(z.string().min(1)).max(20),
  entities: z.array(movieQueryEntitySchema),
  executionPlan: z.object({
    executors: z.array(reasoningExecutorSchema).min(1).max(8),
    rankingStrategy: z.string().min(1).optional(),
    retrievalStrategy: reasoningRetrievalStrategySchema.optional(),
    mergeStrategy: z.string().min(1).optional(),
  }).strict(),
}).strict().superRefine((plan, context) => {
  if (!plan.requiresRetrieval
    && plan.executionPlan.retrievalStrategy
    && plan.executionPlan.retrievalStrategy !== 'NONE')
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['executionPlan', 'retrievalStrategy'],
      message: 'Non-retrieval plans must use NONE',
    });
  if (plan.reasoningType === 'COMPARATIVE'
    && !plan.executionPlan.executors.includes('ComparisonExecutor'))
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['executionPlan', 'executors'],
      message: 'Comparative reasoning requires ComparisonExecutor',
    });
});

export const reasoningInputSchema = z.object({
  originalQuery: z.string(),
  rewrittenQuery: z.string(),
  semanticIntent: movieQueryIrSchema,
  entities: z.array(movieQueryEntitySchema),
  conversationContext: activeContextSchema,
  previousReasoning: reasoningPlanSchema.optional(),
}).strict();

export type ReasoningGoal = z.infer<typeof reasoningGoalSchema>;
export type ReasoningType = z.infer<typeof reasoningTypeSchema>;
export type ReasoningPlan = z.infer<typeof reasoningPlanSchema>;
export type ReasoningInput = z.infer<typeof reasoningInputSchema>;

import { logger } from '@/logger';
import { QueryPlannerService } from './query-planner.service.js';
import type { MovieQueryIR, QueryPlan } from '@/interfaces/query-understanding';
import { queryPlanSchema } from '@/interfaces/query-understanding';
import { RetrievalCacheService } from '@/services/cache';
import { PlannerPromptRenderer } from './planner-prompt-renderer.service.js';
import type { ConversationState } from '@/interfaces/conversations';
import { ConversationStateService } from '@/services/conversations';
import { QueryPlanValidator } from './query-plan-validator.service.js';
import { PlannerEntitySanitizer } from './planner-entity-sanitizer.service.js';
import { SemanticIntentEngine } from './semantic-intent-engine.service.js';
import { ContextEntityResolutionEngine } from './context-entity-resolution.service.js';
import { EntityExtractionEngine } from './entity-extraction-engine.service.js';
import { EntityLinkingService } from './entity-linking.service.js';
import { MovieQueryIRCompiler } from './movie-query-ir-compiler.service.js';
import {
  ReasoningPlanner,
  reasoningInputFrom,
} from './reasoning-planner.service.js';
import { EntityAliasDictionary } from './entity-alias-dictionary.service.js';

export class QueryUnderstandingService {
  private static readonly irByPlan = new WeakMap<QueryPlan, MovieQueryIR>();

  static irFor(plan: QueryPlan): MovieQueryIR | null {
    return QueryUnderstandingService.irByPlan.get(plan) ?? null;
  }
  
  static async understand(query: string, conversation?: unknown, conversationState?: ConversationState): Promise<QueryPlan> {
    const startedAt = performance.now();
    const state = conversationState ?? ConversationStateService.empty();
    const canonicalQuery = EntityAliasDictionary.normalizeQuery(query);
    const contextResolution = ContextEntityResolutionEngine.resolve(canonicalQuery, state);
    if (contextResolution.dependency === 'CLARIFICATION') {
      const plan = queryPlanSchema.parse({
        intent: 'CLARIFICATION',
        entities: [],
        section: null,
        filters: {},
        retrievalStrategy: 'NONE',
        needsClarification: true,
        rewrittenQuery: query.trim(),
        executionPlan: { operations: [] },
        linkedEntities: [],
        anchorMovie: null,
      });
      logger.info({
        plannerLatencyMs: Math.round(performance.now() - startedAt),
        plannerBypass: true,
        clarification: true,
        unresolvedReferences: contextResolution.unresolvedReferences ?? [],
      }, 'Query understanding returned structural clarification');

      return plan;
    }
    const extraction = EntityExtractionEngine.extract({
      originalQuery: query,
      resolvedQuery: contextResolution.rewrittenQuery,
      resolvedContextEntities: contextResolution.resolvedEntities,
      conversationContext: contextResolution.activeContext,
    });
    const linking = await EntityLinkingService.link({
      originalQuery: query,
      resolvedQuery: contextResolution.rewrittenQuery,
      extractedEntities: extraction.entities,
      conversationContext: contextResolution.activeContext,
    });
    const semanticIntent = SemanticIntentEngine.understand({
      originalQuery: query,
      resolvedQuery: contextResolution.rewrittenQuery,
      conversationContext: contextResolution.activeContext,
      linkedEntities: linking.entities,
      linkedRelationships: linking.relationships,
    });
    const ir = MovieQueryIRCompiler.compile({
      originalQuery: query,
      resolvedQuery: contextResolution.rewrittenQuery,
      contextResolution,
      linkedEntities: linking.entities,
      semanticIntent,
    });
    const stateSummary = conversationState ? ConversationStateService.summarize(conversationState) : '';
    const cacheInput = {
      movieQueryIr: ir,
      contextResolution,
      extraction,
      linking,
      semanticIntent,
      conversation: PlannerPromptRenderer.serializeConversation(conversation),
      conversationState: stateSummary,
    };
    const cached = await RetrievalCacheService.get<QueryPlan>('plan', cacheInput);
    const parsedCached = queryPlanSchema.safeParse(cached);
    if (parsedCached.success) {
      const validated = QueryPlanValidator.normalize(
        PlannerEntitySanitizer.sanitize(parsedCached.data, query),
      );
      QueryUnderstandingService.irByPlan.set(validated, ir);
      await RetrievalCacheService.set('plan', cacheInput, validated);
      logger.info({ plannerLatencyMs: Math.round(performance.now() - startedAt), cached: true }, 'Query understanding completed');

      return validated;
    }
    const reasoningPlan = await ReasoningPlanner.plan(
      reasoningInputFrom(ir, contextResolution.activeContext),
    );
    const plan = QueryPlanValidator.normalize(PlannerEntitySanitizer.sanitize(
      QueryPlannerService.planIr(ir, reasoningPlan),
      query,
    ));
    QueryUnderstandingService.irByPlan.set(plan, ir);
    await RetrievalCacheService.set('plan', cacheInput, plan);
    logger.info({
      plannerLatencyMs: Math.round(performance.now() - startedAt),
      cached: false,
      task: ir.task,
      intent: plan.intent,
      conversationDependency: ir.conversation.dependency,
      contextResolution,
      extraction,
      linking,
      semanticIntent,
      reasoningPlan,
      entities: plan.entities,
      constraints: plan.filters,
      confidence: ir.confidence,
    }, 'Query understanding completed');

    return plan;
  }
}

import { logger } from '@/logger';
import { HeuristicRouterService } from './heuristic-router.service.js';
import { QueryPlannerService } from './query-planner.service.js';
import type { QueryPlan } from '@/interfaces/query-understanding';
import { queryPlanSchema } from '@/interfaces/query-understanding';
import { RetrievalCacheService } from '@/services/cache';
import { PlannerPromptRenderer } from './planner-prompt-renderer.service.js';
import type { ConversationState } from '@/interfaces/conversations';
import { ConversationStateService } from '@/services/conversations';
import { QueryPlanValidator } from './query-plan-validator.service.js';
import { ConversationReferenceResolver } from './conversation-reference-resolver.service.js';
import { PlannerEntitySanitizer } from './planner-entity-sanitizer.service.js';

export class QueryUnderstandingService {

  
  static async understand(query: string, conversation?: unknown, conversationState?: ConversationState): Promise<QueryPlan> {
    const startedAt = performance.now();
    const stateSummary = conversationState ? ConversationStateService.summarize(conversationState) : '';
    const cacheInput = { query: query.trim(), conversation: PlannerPromptRenderer.serializeConversation(conversation), conversationState: stateSummary };
    const cached = await RetrievalCacheService.get<QueryPlan>('plan', cacheInput);
    const parsedCached = queryPlanSchema.safeParse(cached);
    if (parsedCached.success) {
      const validated = QueryPlanValidator.normalize(
        PlannerEntitySanitizer.sanitize(parsedCached.data, query),
      );
      await RetrievalCacheService.set('plan', cacheInput, validated);
      logger.info({ plannerLatencyMs: Math.round(performance.now() - startedAt), cached: true }, 'Query understanding completed');

      return validated;
    }
    const hasStructuredReferences = Boolean(
      conversationState?.activeMovie
      || conversationState?.lastRecommendation.length
      || conversationState?.lastAssistantMovies.length
      || conversationState?.lastComparedMovies.length,
    );
    const heuristic = hasStructuredReferences ? null : HeuristicRouterService.route(query);
    if (heuristic) {
      logger.debug({ intent: heuristic.intent }, 'Query routed by heuristic');
      const validated = QueryPlanValidator.normalize(
        PlannerEntitySanitizer.sanitize(heuristic, query),
      );
      await RetrievalCacheService.set('plan', cacheInput, validated);
      logger.info({ plannerLatencyMs: Math.round(performance.now() - startedAt), cached: false, intent: heuristic.intent }, 'Query understanding completed');

      return validated;
    }
    const references = conversationState
      ? ConversationReferenceResolver.resolve(query, conversationState)
      : undefined;
    const plan = QueryPlanValidator.normalize(PlannerEntitySanitizer.sanitize(
      await QueryPlannerService.plan(query, conversation, conversationState, references),
      query,
    ));
    await RetrievalCacheService.set('plan', cacheInput, plan);
    logger.info({ plannerLatencyMs: Math.round(performance.now() - startedAt), cached: false, intent: plan.intent }, 'Query understanding completed');

    return plan;
  }
}

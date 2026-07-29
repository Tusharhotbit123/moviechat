import { AnswerComposer } from '@/services/chat/answer-composer.service.js';
import { ConversationStateService } from '@/services/conversations/conversation-state.service.js';
import { ContextEntityResolutionEngine } from '@/services/query-understanding/context-entity-resolution.service.js';
import { EntityExtractionEngine } from '@/services/query-understanding/entity-extraction-engine.service.js';
import { EntityAliasDictionary } from '@/services/query-understanding/entity-alias-dictionary.service.js';
import { HeuristicRouterService } from '@/services/query-understanding/heuristic-router.service.js';
import { MovieQueryIRCompiler } from '@/services/query-understanding/movie-query-ir-compiler.service.js';
import { QueryPlannerService } from '@/services/query-understanding/query-planner.service.js';
import { QueryRouter } from '@/services/query-understanding/query-router.service.js';
import { SemanticIntentEngine } from '@/services/query-understanding/semantic-intent-engine.service.js';
import { KnowledgeRouter } from '@/services/knowledge/knowledge-router.service.js';
import type { ConversationState } from '@/interfaces/conversations';
import { Intent } from '@/interfaces/query-understanding';
import type {
  EvaluationActual,
  BenchmarkTurn,
  MovieChatBenchmark,
} from './evaluation.types.js';
import type { EvaluationAdapter } from './evaluation-runner.js';

const directActual = (
  capability: EvaluationActual['capability'],
  intent: Intent,
  answerType: EvaluationActual['answerType'],
  latencyMs: number,
  preferencesPreserved: boolean,
): EvaluationActual => ({
  capability,
  intent,
  entities: [],
  relationships: [],
  retrievalRoute: ['NONE'],
  knowledgeDomains: [],
  answerType,
  constraints: {},
  movies: [],
  recommendations: [],
  citations: [],
  supportedCitationIds: [],
  unsupportedClaims: 0,
  factualClaims: 0,
  memoryEntities: [],
  resolvedPronouns: [],
  preferencesPreserved,
  cacheHit: false,
  latencyMs,
  plannerMs: 0,
  retrievalMs: 0,
  composerMs: 0,
  llmMs: 0,
  tokens: 0,
  plannerBypassed: true,
  plannerRetries: 0,
  plannerFallback: false,
  promptSize: 0,
  evidenceCount: 0,
  promptReductionPercent: 0,
});

export class DeterministicEvaluationAdapter implements EvaluationAdapter {
  private readonly states = new Map<string, ConversationState>();

  async evaluate(
    benchmark: MovieChatBenchmark,
    turn: BenchmarkTurn,
    _turnIndex: number,
  ): Promise<EvaluationActual> {
    const startedAt = performance.now();
    const previous = this.states.get(benchmark.id) ?? ConversationStateService.empty();
    const state = ConversationStateService.applyAnswerPreferences(previous, turn.query);
    const route = QueryRouter.route(turn.query, state);
    if (route.capability === 'GENERAL_CHAT' || route.capability === 'META') {
      this.states.set(benchmark.id, state);
      const introduction = /\b(?:who are you|introduce yourself)\b/i.test(turn.query);

      return directActual(
        route.capability,
        Intent.GENERAL_CHAT,
        introduction ? 'INTRODUCTION' : 'GENERAL_CHAT',
        performance.now() - startedAt,
        JSON.stringify(state.answerPreferences) !== JSON.stringify(
          ConversationStateService.empty().answerPreferences,
        ) || JSON.stringify(previous.answerPreferences)
          === JSON.stringify(state.answerPreferences),
      );
    }

    const plannerStartedAt = performance.now();
    const context = ContextEntityResolutionEngine.resolve(
      EntityAliasDictionary.normalizeQuery(turn.query),
      state,
    );
    const extraction = EntityExtractionEngine.extract({
      originalQuery: turn.query,
      resolvedQuery: context.rewrittenQuery,
      resolvedContextEntities: context.resolvedEntities,
      conversationContext: context.activeContext,
    });
    const linkedEntities = extraction.entities.map((entity) => ({
      id: `evaluation:${entity.type.toLocaleLowerCase()}:${entity.normalizedValue
        .toLocaleLowerCase().replace(/\s+/g, '-')}`,
      type: entity.type,
      title: entity.normalizedValue,
      aliases: [],
      confidence: entity.confidence,
      metadata: { evaluationFallback: true },
    }));
    const semantic = SemanticIntentEngine.understand({
      originalQuery: turn.query,
      resolvedQuery: context.rewrittenQuery,
      conversationContext: context.activeContext,
      linkedEntities,
      linkedRelationships: [],
    });
    const ir = MovieQueryIRCompiler.compile({
      originalQuery: turn.query,
      resolvedQuery: context.rewrittenQuery,
      contextResolution: context,
      linkedEntities,
      semanticIntent: semantic,
    });
    let plan;
    try {
      plan = QueryPlannerService.planIr(ir);
    } catch {
      plan = HeuristicRouterService.fallback(context.rewrittenQuery);
    }
    const plannerMs = performance.now() - plannerStartedAt;
    const composerStartedAt = performance.now();
    const answerType = AnswerComposer.answerTypeFor(plan.rewrittenQuery, plan);
    const knowledge = KnowledgeRouter.route(answerType, ir);
    const composerMs = performance.now() - composerStartedAt;
    const nextState = ConversationStateService.updateAfterPlan(state, plan);
    this.states.set(benchmark.id, nextState);
    const entities = [
      ir.primaryEntity?.value,
      ...ir.secondaryEntities.map(({ value }) => value),
    ].filter((value): value is string => Boolean(value));

    return {
      capability: route.capability,
      intent: plan.intent,
      entities,
      relationships: ir.relationships.map(({ subject, relation, object }) =>
        `${subject}|${relation}|${object}`),
      retrievalRoute: [...new Set(knowledge.routes.map(({ method }) => method))],
      knowledgeDomains: knowledge.routes.map(({ section }) => section),
      answerType,
      constraints: ir.constraints,
      movies: entities,
      recommendations: [],
      citations: [],
      supportedCitationIds: [],
      unsupportedClaims: 0,
      factualClaims: 0,
      memoryEntities: nextState.activeEntities,
      resolvedPronouns: Object.keys(context.resolvedPronouns),
      preferencesPreserved: JSON.stringify(nextState.answerPreferences)
        === JSON.stringify(state.answerPreferences),
      cacheHit: knowledge.reuseProfile,
      latencyMs: performance.now() - startedAt,
      plannerMs,
      retrievalMs: 0,
      composerMs,
      llmMs: 0,
      tokens: 0,
      plannerBypassed: [
        'GENERAL_CHAT', 'MOVIE_FACT', 'ENTITY_LOOKUP', 'PROPERTY_LOOKUP',
        'SECTION_QUERY', 'LIST_RECOMMENDATION', 'DISCOVERY', 'RANKING',
        'SUMMARY', 'CLARIFICATION',
      ].includes(ir.task),
      plannerRetries: 0,
      plannerFallback: false,
      promptSize: 0,
      evidenceCount: 0,
      promptReductionPercent: 0,
    };
  }
}

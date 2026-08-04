import { Intent, type QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { ConversationResolutionResult } from '@/interfaces/conversations';
import type { CanonicalQuery } from '@/services/preprocessing';
import {
  EmotionClassificationNetwork,
  IntentClassificationNetwork,
  type Classification,
  type NeuralIntentClassification,
} from './neural-classifiers.service.js';
import { IntentDecisionResolver } from './intent-decision.service.js';
import { NlpQueryAnalyzer } from './nlp-query-analyzer.service.js';
import {
  AnalysisEntityExtractor,
  ConstraintExtractor,
  ConversationContextAnalyzer,
  RetrievalStrategyPlanner,
  SentimentAnalyzer,
  QueryTaskResolver,
  validIntent,
} from './query-analyzers.service.js';

export type QueryAnalysisDependencies = Readonly<{
  classifyIntent: (query: string) => Promise<Classification | NeuralIntentClassification>;
  classifyEmotion: (query: string) => Promise<Classification>;
}>;

const defaultDependencies: QueryAnalysisDependencies = {
  classifyIntent: (query) => IntentClassificationNetwork.classify(query),
  classifyEmotion: (query) => EmotionClassificationNetwork.classify(query),
};

export class QueryAnalysisEngine {
  static async analyze(
    query: CanonicalQuery,
    dependencies: QueryAnalysisDependencies = defaultDependencies,
    resolution?: ConversationResolutionResult,
  ): Promise<QueryAnalysisResult> {
    const intent = await dependencies.classifyIntent(query.normalizedQuery);
    const emotion = await dependencies.classifyEmotion(query.normalizedQuery);
    const semanticQuery = query.originalQuery;
    const deterministic = NlpQueryAnalyzer.analyze(semanticQuery);
    const contextRequired =
      ConversationContextAnalyzer.requiresContext(deterministic) ||
      resolution?.conversationReferences.some(({ status }) => status !== 'RESOLVED') ===
        true;
    const deterministicConfidence = contextRequired
      ? Math.min(deterministic.confidence, 0.7)
      : deterministic.confidence || 0.82;
    const classifiedIntent = validIntent(intent.label);
    const decision = IntentDecisionResolver.resolve(
      {
        label: classifiedIntent,
        confidence: intent.confidence,
        rankings: 'rankings' in intent ? intent.rankings : Object.freeze([]),
      },
      semanticQuery,
      deterministic,
    );
    const unresolvedConversationReference =
      resolution?.conversationReferences.some(({ status }) => status !== 'RESOLVED') ===
      true;
    const resolvedIntent = unresolvedConversationReference
      ? Intent.CLARIFICATION
      : decision.intent;
    const entities = new Map(
      AnalysisEntityExtractor.extract(deterministic).map((entity) => [
        entity.normalizedValue.toLocaleLowerCase(),
        entity,
      ]),
    );
    for (const entity of resolution?.resolvedEntities ?? [])
      entities.set(entity.normalizedName.toLocaleLowerCase(), {
        type: entity.type,
        value: entity.name,
        normalizedValue: entity.normalizedName,
        confidence: entity.confidence,
      });
    const resolvedConstraints = resolution?.resolvedConstraints ?? {};
    const currentConstraints = ConstraintExtractor.extract(deterministic);
    const constraints: Record<string, string | number | boolean | readonly string[]> = {
      ...resolvedConstraints,
    };
    for (const [key, current] of Object.entries(currentConstraints)) {
      const previous = constraints[key];
      constraints[key] =
        Array.isArray(previous) && Array.isArray(current)
          ? [
              ...new Set<string>([
                ...(previous as readonly string[]),
                ...(current as readonly string[]),
              ]),
            ]
          : current;
    }
    const overallConfidence = unresolvedConversationReference
      ? (resolution?.confidence ?? 0)
      : decision.usedDeterministicFallback
        ? deterministicConfidence
        : intent.confidence;

    return Object.freeze({
      intent: resolvedIntent,
      task: QueryTaskResolver.resolve(resolvedIntent, deterministic),
      emotion: emotion.label,
      sentiment: SentimentAnalyzer.analyze(query.semanticTokens),
      entities: Object.freeze([...entities.values()]),
      constraints: Object.freeze({ ...constraints }),
      retrievalStrategy: RetrievalStrategyPlanner.plan(resolvedIntent, deterministic),
      intentConfidence: intent.confidence,
      emotionConfidence: emotion.confidence,
      deterministicConfidence,
      overallConfidence,
      confidence: overallConfidence,
    });
  }
}

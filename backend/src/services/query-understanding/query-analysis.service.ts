import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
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
  classifyIntent: (
    query: string,
  ) => Promise<Classification | NeuralIntentClassification>;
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
  ): Promise<QueryAnalysisResult> {
    const intent = await dependencies.classifyIntent(query.normalizedQuery);
    const emotion = await dependencies.classifyEmotion(query.normalizedQuery);
    const deterministic = NlpQueryAnalyzer.analyze(query.originalQuery);
    const contextRequired = ConversationContextAnalyzer.requiresContext(deterministic);
    const deterministicConfidence = contextRequired
      ? Math.min(deterministic.confidence, 0.7)
      : deterministic.confidence || 0.82;
    const classifiedIntent = validIntent(intent.label);
    const decision = IntentDecisionResolver.resolve(
      {
        label: classifiedIntent,
        confidence: intent.confidence,
        rankings: 'rankings' in intent
          ? intent.rankings
          : Object.freeze([]),
      },
      query.originalQuery,
      deterministic,
    );
    const resolvedIntent = decision.intent;
    const entities = AnalysisEntityExtractor.extract(deterministic);
    const constraints = ConstraintExtractor.extract(deterministic);
    const overallConfidence = decision.usedDeterministicFallback
      ? deterministicConfidence
      : intent.confidence;

    return Object.freeze({
      intent: resolvedIntent,
      task: QueryTaskResolver.resolve(resolvedIntent, deterministic),
      emotion: emotion.label,
      sentiment: SentimentAnalyzer.analyze(query.semanticTokens),
      entities: Object.freeze([...entities]),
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

import {
  Intent,
  intentForValue,
  type AnalysisRetrievalStrategy,
  type MovieQueryEntity,
  type QueryTask,
  type QuerySentiment,
} from '@/interfaces/query-understanding';
import type { NlpQueryAnalysis } from './nlp-query-analyzer.service.js';

const positive = new Set([
  'amazing',
  'best',
  'enjoy',
  'excellent',
  'favorite',
  'good',
  'great',
  'love',
]);
const negative = new Set([
  'awful',
  'bad',
  'boring',
  'dislike',
  'hate',
  'terrible',
  'worst',
]);

export class SentimentAnalyzer {
  static analyze(tokens: readonly string[]): QuerySentiment {
    const score = tokens.reduce(
      (total, token) =>
        total + (positive.has(token) ? 1 : 0) - (negative.has(token) ? 1 : 0),
      0,
    );
    if (score > 0) return 'POSITIVE';
    if (score < 0) return 'NEGATIVE';

    return 'NEUTRAL';
  }
}

export class AnalysisEntityExtractor {
  static extract(analysis: NlpQueryAnalysis): readonly MovieQueryEntity[] {
    return analysis.entities.map((value) => ({
      type: 'MOVIE',
      value,
      normalizedValue: value,
      confidence: analysis.confidence || 0.8,
    }));
  }
}

export class ConstraintExtractor {
  static extract(
    analysis: NlpQueryAnalysis,
  ): Readonly<Record<string, string | number | boolean | readonly string[]>> {
    return analysis.constraints;
  }
}

export class ConversationContextAnalyzer {
  static requiresContext(analysis: NlpQueryAnalysis): boolean {
    return analysis.conversationReferences.length > 0;
  }
}

export class RetrievalStrategyPlanner {
  static plan(intent: Intent, analysis: NlpQueryAnalysis): AnalysisRetrievalStrategy {
    if (intent === Intent.GENERAL_CHAT) return 'NONE';
    if (intent === Intent.CLARIFICATION) return 'MEMORY';
    if (intent === Intent.DISCOVERY) return 'KEYWORD';
    if (analysis.entities.length && intent === Intent.ENTITY_INFO) return 'EXACT_ENTITY';
    if ([
      Intent.MOVIE_FACT,
      Intent.ENTITY_INFO,
      Intent.SECTION_QUERY,
      Intent.COMPARISON,
      Intent.RECOMMENDATION,
      Intent.LIST_RECOMMENDATION,
      Intent.SIMILAR_MOVIES,
      Intent.EXPLANATION,
      Intent.WHY_QUESTION,
      Intent.HOW_QUESTION,
      Intent.OPINION,
    ].includes(intent)) return 'HYBRID';

    return 'SEMANTIC';
  }
}

export class QueryTaskResolver {
  static resolve(intent: Intent, analysis: NlpQueryAnalysis): QueryTask {
    if (intent === Intent.GENERAL_CHAT) return 'GREETING';
    if (intent === Intent.CLARIFICATION) return 'FOLLOW_UP_CONVERSATION';
    if ([
      Intent.RECOMMENDATION,
      Intent.LIST_RECOMMENDATION,
      Intent.SIMILAR_MOVIES,
    ].includes(intent)) return 'MOVIE_RECOMMENDATION';
    if (intent === Intent.COMPARISON) return 'MOVIE_COMPARISON';
    if (intent === Intent.DISCOVERY && analysis.aggregate)
      return 'DATABASE_STATISTICS';
    if (intent === Intent.ENTITY_INFO) return 'METADATA_QUERY';
    if (intent === Intent.DISCOVERY) return 'RAG_QUESTION';
    if ([
      Intent.MOVIE_FACT,
      Intent.SECTION_QUERY,
      Intent.EXPLANATION,
      Intent.WHY_QUESTION,
      Intent.HOW_QUESTION,
      Intent.OPINION,
    ].includes(intent)) return 'RAG_QUESTION';

    return 'UNKNOWN_QUERY';
  }
}

export const validIntent = (label: string): Intent => {
  const intent = intentForValue(label);
  if (!intent)
    throw new Error(`Intent model returned unsupported label "${label}"`);

  return intent;
};

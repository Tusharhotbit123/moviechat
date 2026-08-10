import { env } from '@/config/env.js';
import { Intent } from '@/interfaces/query-understanding';
import type { NeuralIntentClassification } from './neural-classifiers.service.js';
import {
  isGeneralConversation,
  type NlpQueryAnalysis,
} from './nlp-query-analyzer.service.js';

export type IntentDecision = Readonly<{
  intent: Intent;
  usedDeterministicFallback: boolean;
  confidenceBand: 'HIGH' | 'MEDIUM' | 'LOW' | 'VERY_LOW';
  reason:
    'MODEL_ACCEPTED' | 'LOW_CONFIDENCE' | 'VERY_LOW_CONFIDENCE' | 'STRUCTURAL_REJECTION';
}>;

const confidenceBand = (confidence: number): IntentDecision['confidenceBand'] => {
  if (confidence >= env.INTENT_HIGH_CONFIDENCE) return 'HIGH';
  if (confidence >= env.INTENT_MEDIUM_CONFIDENCE) return 'MEDIUM';
  if (confidence >= env.INTENT_LOW_CONFIDENCE) return 'LOW';

  return 'VERY_LOW';
};

const explicitComparison = (query: string): boolean =>
  /\b(?:compare|comparison|versus|vs\.?|difference(?:s)?\s+between)\b/iu.test(query);

const similarityRequest = (query: string): boolean =>
  /\b(?:movies?|films?)\s+(?:like|similar\s+to)\s+\S+/iu.test(query) ||
  /\b(?:like|similar\s+to)\s+\S+/iu.test(query);

const structurallyValid = (
  intent: Intent,
  query: string,
  analysis: NlpQueryAnalysis,
): boolean => {
  if (intent === Intent.SIMILAR_MOVIES)
    return analysis.entities.length > 0 || similarityRequest(query);
  if (intent === Intent.COMPARISON)
    return analysis.entities.length >= 2 || explicitComparison(query);
  if (intent === Intent.CLARIFICATION) return analysis.conversationReferences.length > 0;
  if (intent === Intent.WHY_QUESTION) return /^\s*why\b/iu.test(query);
  if (intent === Intent.HOW_QUESTION) return /^\s*how\b/iu.test(query);

  return true;
};

const deterministicIntent = (query: string, analysis: NlpQueryAnalysis): Intent => {
  const normalized = query.trim();
  if (isGeneralConversation(normalized)) return Intent.GENERAL_CHAT;
  if (similarityRequest(normalized)) return Intent.SIMILAR_MOVIES;
  if (explicitComparison(normalized)) return Intent.COMPARISON;
  if (/^\s*why\b/iu.test(normalized)) return Intent.WHY_QUESTION;
  if (/^\s*how\b/iu.test(normalized)) return Intent.HOW_QUESTION;
  if (/\b(?:recommend|suggest|what\s+should\s+(?:i|we)\s+watch)\b/iu.test(normalized)) {
    const requestsList =
      /\b(?:list|top|best)\b/iu.test(normalized) ||
      /\b(?:movies|films)\b/iu.test(normalized) ||
      typeof analysis.constraints.count === 'number';

    return requestsList ? Intent.LIST_RECOMMENDATION : Intent.RECOMMENDATION;
  }
  if (/\b(?:how\s+many|count|average|total)\b/iu.test(normalized))
    return Intent.DISCOVERY;
  if (/\b(?:who\s+directed|director|actor|cast|character|franchise)\b/iu.test(normalized))
    return Intent.ENTITY_INFO;
  if (/\b(?:explain|meaning|ending)\b/iu.test(normalized)) return Intent.EXPLANATION;
  if (/\b(?:opinion|review|what\s+do\s+you\s+think)\b/iu.test(normalized))
    return Intent.OPINION;
  if (analysis.conversationReferences.length > 0) return Intent.CLARIFICATION;
  if (analysis.entities.length > 0) return Intent.MOVIE_FACT;
  if (analysis.tokens.length <= 3) return Intent.GENERAL_CHAT;

  return Intent.MOVIE_FACT;
};

export class IntentDecisionResolver {
  static resolve(
    classification: NeuralIntentClassification,
    query: string,
    analysis: NlpQueryAnalysis,
  ): IntentDecision {
    const band = confidenceBand(classification.confidence);
    if (band === 'LOW' || band === 'VERY_LOW')
      return Object.freeze({
        intent: deterministicIntent(query, analysis),
        usedDeterministicFallback: true,
        confidenceBand: band,
        reason: band === 'VERY_LOW' ? 'VERY_LOW_CONFIDENCE' : 'LOW_CONFIDENCE',
      });
    if (isGeneralConversation(query) && classification.label !== Intent.GENERAL_CHAT)
      return Object.freeze({
        intent: Intent.GENERAL_CHAT,
        usedDeterministicFallback: true,
        confidenceBand: band,
        reason: 'STRUCTURAL_REJECTION',
      });
    if (!structurallyValid(classification.label, query, analysis))
      return Object.freeze({
        intent: deterministicIntent(query, analysis),
        usedDeterministicFallback: true,
        confidenceBand: band,
        reason: 'STRUCTURAL_REJECTION',
      });

    return Object.freeze({
      intent: classification.label,
      usedDeterministicFallback: false,
      confidenceBand: band,
      reason: 'MODEL_ACCEPTED',
    });
  }
}

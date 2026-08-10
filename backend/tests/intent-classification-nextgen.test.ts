import { describe, expect, it } from 'vitest';
import {
  INTENT_CANDIDATE_HYPOTHESES,
  INTENT_HYPOTHESES,
  INTENT_VALUES,
  Intent,
  intentForHypothesis,
} from '@/interfaces/query-understanding';
import { QueryAnalysisEngine } from '@/services/chat/query-understanding';
import { IntentDecisionResolver } from '@/services/chat/query-understanding/intent-decision.service.js';
import { NlpQueryAnalyzer } from '@/services/chat/query-understanding/nlp-query-analyzer.service.js';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';

const classification = (label: Intent, confidence: number) => ({
  label,
  confidence,
  rankings: Object.freeze([{ intent: label, confidence }]),
});

describe('canonical intent hypotheses', () => {
  it('defines one unique, human-readable hypothesis per intent', () => {
    expect(INTENT_HYPOTHESES).toHaveLength(14);
    expect(new Set(INTENT_VALUES).size).toBe(INTENT_HYPOTHESES.length);
    expect(new Set(INTENT_CANDIDATE_HYPOTHESES).size).toBe(INTENT_HYPOTHESES.length);
    expect(
      INTENT_CANDIDATE_HYPOTHESES.every((value) => value.startsWith('The user ')),
    ).toBe(true);
    for (const { intent, hypothesis } of INTENT_HYPOTHESES)
      expect(intentForHypothesis(hypothesis)).toBe(intent);
  });

  it('rejects model hypotheses outside the canonical registry', () => {
    expect(() => intentForHypothesis('GENERAL_CHAT')).toThrow(
      'Intent model returned unknown hypothesis',
    );
  });
});

describe('intent confidence and structural policy', () => {
  it('uses deterministic greeting evidence for a low-confidence prediction', () => {
    const result = IntentDecisionResolver.resolve(
      classification(Intent.SIMILAR_MOVIES, 0.3),
      'hey',
      NlpQueryAnalyzer.analyze('hey'),
    );

    expect(result).toMatchObject({
      intent: Intent.GENERAL_CHAT,
      usedDeterministicFallback: true,
      confidenceBand: 'LOW',
      reason: 'LOW_CONFIDENCE',
    });
  });

  it('rejects structurally impossible high-confidence intents', () => {
    const similar = IntentDecisionResolver.resolve(
      classification(Intent.SIMILAR_MOVIES, 0.9),
      'hello there',
      NlpQueryAnalyzer.analyze('hello there'),
    );
    const why = IntentDecisionResolver.resolve(
      classification(Intent.WHY_QUESTION, 0.9),
      'tell me about Arrival',
      NlpQueryAnalyzer.analyze('tell me about Arrival'),
    );

    expect(similar.intent).not.toBe(Intent.SIMILAR_MOVIES);
    expect(similar.reason).toBe('STRUCTURAL_REJECTION');
    expect(why.intent).not.toBe(Intent.WHY_QUESTION);
    expect(why.reason).toBe('STRUCTURAL_REJECTION');
  });

  it.each([
    ['hey', Intent.GENERAL_CHAT],
    ['recommend a sci-fi movie', Intent.RECOMMENDATION],
    ['movies like Interstellar', Intent.SIMILAR_MOVIES],
    ['compare Interstellar and Arrival', Intent.COMPARISON],
    ['who directed Oppenheimer?', Intent.ENTITY_INFO],
  ] as const)(
    'resolves %s safely when neural confidence is low',
    async (query, expected) => {
      const result = await QueryAnalysisEngine.analyze(
        QueryPreprocessingService.process(query),
        {
          classifyIntent: async () => classification(Intent.OPINION, 0.3),
          classifyEmotion: async () => ({ label: 'neutral', confidence: 0.8 }),
        },
      );

      expect(result.intent).toBe(expected);
      expect(result.intentConfidence).toBe(0.3);
      expect(result.emotionConfidence).toBe(0.8);
      expect(result.overallConfidence).toBe(result.deterministicConfidence);
      expect(result.confidence).toBe(result.overallConfidence);
    },
  );

  it.each([
    'hi',
    'hello',
    'hey',
    'hey, how are you?',
    'how are you doing?',
    'introduce yourself',
    'what can you do?',
    'thanks',
    'good morning',
  ])('keeps general conversation out of movie retrieval for %j', async (query) => {
    const result = await QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process(query),
      {
        classifyIntent: async () => classification(Intent.MOVIE_FACT, 0.95),
        classifyEmotion: async () => ({ label: 'neutral', confidence: 0.8 }),
      },
    );

    expect(result.intent).toBe(Intent.GENERAL_CHAT);
    expect(result.entities.filter(({ type }) => type === 'MOVIE')).toEqual([]);
    expect(result.retrievalStrategy).toBe('NONE');
  });
});

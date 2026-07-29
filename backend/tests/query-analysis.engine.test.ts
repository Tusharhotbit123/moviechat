import { describe, expect, it, vi } from 'vitest';
import { Intent } from '@/interfaces/query-understanding';
import { QueryPreprocessingService } from '@/services/preprocessing';
import {
  AnalysisEntityExtractor,
  ConstraintExtractor,
  ConversationContextAnalyzer,
  NlpQueryAnalyzer,
  QueryAnalysisEngine,
  RetrievalStrategyPlanner,
  SentimentAnalyzer,
} from '@/services/query-understanding';

describe('QueryAnalysisEngine', () => {
  it('executes independent neural classifiers sequentially and returns a compact DTO', async () => {
    const calls: string[] = [];
    const canonical = QueryPreprocessingService.process(
      'Recommend 5 science fiction movies from 1999',
    );
    const result = await QueryAnalysisEngine.analyze(canonical, {
      classifyIntent: vi.fn(async () => {
        calls.push('intent');

        return { label: 'LIST_RECOMMENDATION', confidence: 0.96 };
      }),
      classifyEmotion: vi.fn(async () => {
        calls.push('emotion');

        return { label: 'curiosity', confidence: 0.9 };
      }),
    });

    expect(calls).toEqual(['intent', 'emotion']);
    expect(result).toMatchObject({
      intent: 'LIST_RECOMMENDATION',
      emotion: 'curiosity',
      sentiment: 'NEUTRAL',
      retrievalStrategy: 'HYBRID',
      constraints: {
        genre: ['Science Fiction'],
        count: 5,
        year: 1999,
      },
    });
    expect(result.confidence).toBeGreaterThan(0.9);
    expect(result).toMatchObject({
      intentConfidence: 0.96,
      emotionConfidence: 0.9,
      deterministicConfidence: 0.9,
      overallConfidence: 0.96,
      confidence: 0.96,
    });
    expect(Object.keys(result).sort()).toEqual(
      [
        'intent',
        'task',
        'emotion',
        'sentiment',
        'entities',
        'constraints',
        'retrievalStrategy',
        'intentConfidence',
        'emotionConfidence',
        'deterministicConfidence',
        'overallConfidence',
        'confidence',
      ].sort(),
    );
  });

  it('does not expose model internals', async () => {
    const result = await QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process('Who directed it?'),
      {
        classifyIntent: async () => ({
          label: 'CLARIFICATION',
          confidence: 0.8,
        }),
        classifyEmotion: async () => ({ label: 'neutral', confidence: 0.9 }),
      },
    );

    expect(result).not.toHaveProperty('logits');
    expect(result).not.toHaveProperty('probabilities');
    expect(result).not.toHaveProperty('modelsUsed');
  });

  it('rejects unsupported neural intent labels instead of using a hardcoded fallback', async () => {
    await expect(QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process('Unknown model label'),
      {
        classifyIntent: async () => ({ label: 'NOT_A_SUPPORTED_INTENT', confidence: 0.9 }),
        classifyEmotion: async () => ({ label: 'neutral', confidence: 0.9 }),
      },
    )).rejects.toThrow('Intent model returned unsupported label');
  });
});

describe('deterministic query analyzers', () => {
  const analysis = NlpQueryAnalyzer.analyze(
    'Recommend 3 good science fiction movies from 1999',
  );

  it('analyzes sentiment', () => {
    expect(SentimentAnalyzer.analyze(['a', 'good', 'movie'])).toBe('POSITIVE');
    expect(SentimentAnalyzer.analyze(['a', 'bad', 'movie'])).toBe('NEGATIVE');
    expect(SentimentAnalyzer.analyze(['a', 'movie'])).toBe('NEUTRAL');
  });

  it('extracts entities and constraints', () => {
    expect(AnalysisEntityExtractor.extract(analysis)).toEqual([]);
    expect(ConstraintExtractor.extract(analysis)).toMatchObject({
      count: 3,
      genre: ['Science Fiction'],
      year: 1999,
    });
  });

  it('detects context requirements and plans retrieval', () => {
    expect(ConversationContextAnalyzer.requiresContext(analysis)).toBe(false);
    expect(
      ConversationContextAnalyzer.requiresContext(
        NlpQueryAnalyzer.analyze('What about it?'),
      ),
    ).toBe(true);
    expect(
      RetrievalStrategyPlanner.plan(Intent.RECOMMENDATION, analysis),
    ).toBe('HYBRID');
  });

});

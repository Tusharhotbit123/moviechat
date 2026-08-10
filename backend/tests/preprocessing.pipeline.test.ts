import { describe, expect, it } from 'vitest';
import { QueryPreprocessingService, type QueryProcessor } from '@/services/chat/preprocessing';

describe('QueryPreprocessingService', () => {
  it('returns only the canonical query without internal stage snapshots', () => {
    const original = "  Ｉ'Ｍ\u200B   heyyyy btw!!! 😊😊  Next sentence. ";
    const result = QueryPreprocessingService.process(original);

    expect(result.originalQuery).toBe(original);
    expect(result.normalizedQuery).toBe('i am hey by the way! 😊 next sentence.');
    expect(result).not.toHaveProperty('processingStages');
    expect(result.language).toBe('en');
    expect(result.flags.hasEmojis).toBe(true);
  });

  it('produces clean complete and lightweight semantic token streams', () => {
    const result = QueryPreprocessingService.process(
      'What is at https://example.com??? Email me@example.com 😊😊',
    );

    expect(result.tokens).toEqual([
      'what',
      'is',
      'at',
      'https://example.com',
      'email',
      'me@example.com',
      '😊',
    ]);
    expect(result.semanticTokens).toEqual(['what', 'is', 'at', 'email']);
    expect(result.tokens).not.toContain('?');
    expect(result.tokens).not.toContain('');
  });

  it('accepts independently injected stateless processors', () => {
    const suffix: QueryProcessor = {
      name: 'suffix',
      process: (context) => ({
        ...context,
        normalizedQuery: `${context.normalizedQuery}!`,
      }),
    };
    const result = QueryPreprocessingService.process('hello', [suffix]);

    expect(result).toMatchObject({
      originalQuery: 'hello',
      normalizedQuery: 'hello!',
    });
  });

  it('returns compact debug metrics without intermediate states', () => {
    const debug = QueryPreprocessingService.debug('Hello');

    expect(debug.processors).toHaveLength(13);
    expect(debug.stageCount).toBe(13);
    expect(debug.executionTimeMs).toBeGreaterThanOrEqual(0);
    expect(debug).not.toHaveProperty('stages');
    expect(debug.result).not.toHaveProperty('processingStages');
  });
});

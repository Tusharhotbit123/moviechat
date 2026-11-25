import { describe, expect, it } from 'vitest';
import { ConversationContextService } from '@/services/chat/conversation/conversation-context.service.js';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { NlpQueryAnalyzer } from '@/services/chat/query-understanding/nlp-query-analyzer.service.js';

const resolve = (query: string) =>
  ConversationContextService.resolve(
    QueryPreprocessingService.process(query),
    NlpQueryAnalyzer.analyze(query),
    [],
  );

describe('current-turn discourse regressions', () => {
  it('resolves same-turn movie references without past memory', () => {
    const result = resolve(
      'Who played Bruce Wayne in The Dark Knight, who directed it, and what was the critical reception of the film?',
    );

    expect(result.resolvedQuery).toBe(
      'Who played Bruce Wayne in The Dark Knight, who directed The Dark Knight, and what was the critical reception of The Dark Knight?',
    );
  });

  it('resolves a local character possessive before another entity type', () => {
    const result = resolve(
      'Tell me about Wolverine and his relationship with the X-Men.',
    );

    expect(result.resolvedQuery).toBe(
      "Tell me about Wolverine and Wolverine's relationship with the X-Men.",
    );
    expect(result.currentTurnDiscourse).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'CHARACTER', name: 'Wolverine' }),
        expect.objectContaining({ type: 'FRANCHISE', name: 'X-Men' }),
      ]),
    );
  });

  it('preserves a two-movie current-turn comparison operation', () => {
    const result = resolve('Compare Inception and Interstellar. Which one is longer?');

    expect(result.status).toBe('RESOLVED');
    expect(result.conversationReferences[0]?.resolvedTo).toEqual([
      'Inception',
      'Interstellar',
    ]);
  });

  it('keeps extracted entities concrete and confidence-free', () => {
    expect(
      NlpQueryAnalyzer.analyze(
        'Tell me about Wolverine in the X-Men films and his character.',
      ).entities,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Wolverine' }),
        expect.objectContaining({ name: 'X-Men' }),
      ]),
    );
  });
});

import { describe, expect, it } from 'vitest';
import { NlpQueryAnalyzer } from '@/services/chat/query-understanding/nlp-query-analyzer.service.js';

describe('NlpQueryAnalyzer', () => {
  it('extracts only entities and supported retrieval filters', () => {
    const result = NlpQueryAnalyzer.analyze(
      'Show Spanish drama movies starring Penélope Cruz under 2 hours after 2010',
    );

    expect(Object.keys(result).sort()).toEqual(['entities', 'filters']);
    expect(result.filters).toEqual({
      genre: ['Drama'],
      year: { gt: 2010 },
      runtime: 120,
      language: 'Spanish',
      actor: 'Penélope Cruz',
    });
    expect(result.entities).toContainEqual({ type: 'ACTOR', name: 'Penélope Cruz' });
  });

  it('does not perform conversation-reference or aggregate planning', () => {
    const result = NlpQueryAnalyzer.analyze('How many movies did he direct?');

    expect(result).not.toHaveProperty('conversationReferences');
    expect(result).not.toHaveProperty('aggregate');
    expect(result).not.toHaveProperty('confidence');
  });
});

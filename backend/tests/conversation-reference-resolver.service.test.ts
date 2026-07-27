import { describe, expect, it } from 'vitest';
import { ConversationStateService } from '@/services/conversations';
import { ConversationReferenceResolver } from '@/services/query-understanding';

describe('ConversationReferenceResolver', () => {
  it('resolves singular references from activeMovie', () => {
    const state = { ...ConversationStateService.empty(), activeMovie: 'Arrival' };

    expect(ConversationReferenceResolver.resolve('Why did you choose that?', state))
      .toEqual({
        detected: true,
        ambiguous: false,
        entities: ['Arrival'],
        source: 'ACTIVE_MOVIE',
      });
  });

  it('resolves plural and ordinal references from the latest assistant list', () => {
    const state = {
      ...ConversationStateService.empty(),
      lastAssistantMovies: ['Arrival', 'Contact'],
      lastRecommendation: ['Interstellar'],
    };

    expect(ConversationReferenceResolver.resolve('Compare them.', state).entities)
      .toEqual(['Arrival', 'Contact']);
    expect(ConversationReferenceResolver.resolve('Tell me about the second one.', state))
      .toMatchObject({ entities: ['Contact'], ambiguous: false });
  });

  it('uses recommendation and comparison lists when no assistant list is available', () => {
    const recommendation = {
      ...ConversationStateService.empty(),
      lastRecommendation: ['The Matrix'],
    };
    const comparison = {
      ...ConversationStateService.empty(),
      lastComparedMovies: ['Interstellar', 'Arrival'],
    };

    expect(ConversationReferenceResolver.resolve('Is it worth watching?', recommendation))
      .toMatchObject({ entities: ['The Matrix'], source: 'LAST_RECOMMENDATION' });
    expect(ConversationReferenceResolver.resolve('Which of them is better?', comparison))
      .toMatchObject({
        entities: ['Interstellar', 'Arrival'],
        source: 'LAST_COMPARISON',
      });
  });

  it('marks unresolved singular and invalid ordinal references as ambiguous', () => {
    const state = {
      ...ConversationStateService.empty(),
      lastAssistantMovies: ['Arrival', 'Contact'],
    };

    expect(ConversationReferenceResolver.resolve('Why that?', state))
      .toMatchObject({ detected: true, ambiguous: true, entities: [] });
    expect(ConversationReferenceResolver.resolve('What about the second one?', {
      ...ConversationStateService.empty(),
      lastRecommendation: ['Arrival'],
    })).toMatchObject({ detected: true, ambiguous: true, entities: [] });
  });

  it('prefers a movie pronoun over a non-movie demonstrative in the same query', () => {
    const state = {
      ...ConversationStateService.empty(),
      activeMovie: 'Interstellar',
      activeEntities: ['Interstellar'],
    };

    expect(ConversationReferenceResolver.resolve(
      'Leaving those themes aside, who directed it?',
      state,
    )).toMatchObject({
      detected: true,
      ambiguous: false,
      entities: ['Interstellar'],
      source: 'ACTIVE_MOVIE',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { ConversationStateService } from '@/services/conversations';
import {
  ContextEntityResolutionEngine,
  EntityExtractionEngine,
  EntityLinkingService,
  MovieQueryIRCompiler,
  SemanticIntentEngine,
} from '@/services/query-understanding';
import type { ActiveContext } from '@/interfaces/query-understanding';
import type { MovieEntityLinker } from '@/services/query-understanding';

const emptyContext: ActiveContext = {
  currentMovie: null,
  currentMovies: [],
  currentFranchise: null,
  currentPeople: [],
  currentRecommendationList: [],
  currentComparison: [],
  currentGenre: null,
  currentTopic: 'GENERAL_CHAT',
  previousSemanticFrame: null,
  currentLinkedEntities: [],
};

const noCatalogMatch: MovieEntityLinker = {
  resolve: async () => ({
    resolved: false,
    needsClarification: false,
    confidence: 0,
    strategy: null,
    candidates: [],
  }),
};

const linkQuery = async (query: string) => {
  const extraction = EntityExtractionEngine.extract({
    originalQuery: query,
    resolvedQuery: query,
    resolvedContextEntities: [],
    conversationContext: emptyContext,
  });

  return EntityLinkingService.link({
    originalQuery: query,
    resolvedQuery: query,
    extractedEntities: extraction.entities,
    conversationContext: emptyContext,
  }, { movieLinker: noCatalogMatch });
};

describe('EntityLinkingService', () => {
  it.each([
    ['Movies like Interstellar', 'similar_to', 'Interstellar'],
    ['Movies similar to Titanic', 'similar_to', 'Titanic'],
    ['Movies directed by Nolan', 'directed_by', 'Christopher Nolan'],
    ['Movies starring Tom Cruise', 'stars', 'Tom Cruise'],
    ['Pixar movies', 'produced_by', 'Pixar Animation Studios'],
    ['Marvel movies after Endgame', 'after', 'Avengers: Endgame'],
    ['Before Iron Man', 'before', 'Iron Man'],
  ])('links entities and relationships for %s', async (
    query,
    relation,
    canonicalTitle,
  ) => {
    const result = await linkQuery(query);
    const entity = result.entities.find(({ title }) => title === canonicalTitle);

    expect(entity).toBeDefined();
    expect(entity?.id).toBeTruthy();
    expect(result.relationships).toContainEqual(expect.objectContaining({
      relation,
      object: entity?.id,
    }));
  });

  it.each([
    ['LOTR', 'The Lord of the Rings', 'FRANCHISE'],
    ['TDK', 'The Dark Knight', 'MOVIE'],
    ['MI', 'Mission: Impossible', 'FRANCHISE'],
    ['Mission Impossible Fallout', 'Mission: Impossible – Fallout', 'MOVIE'],
    ['Spider-Man 2', 'Spider-Man 2', 'MOVIE'],
  ])('canonicalizes alias %s', async (query, title, type) => {
    const result = await linkQuery(query);
    const linked = result.entities.find((entity) =>
      entity.title === title && entity.type === type);

    expect(linked).toBeDefined();
    expect(linked?.id).toBeTruthy();
  });

  it('reuses the canonical linked entity for a pronoun follow-up', async () => {
    const linkedTitanic = {
      id: 'movie-123',
      type: 'MOVIE' as const,
      title: 'Titanic',
      aliases: ['Titanic (1997)'],
      confidence: 0.99,
      metadata: { releaseYear: 1997 },
    };
    const state = {
      ...ConversationStateService.empty(),
      activeMovie: 'Titanic',
      activeEntities: ['Titanic'],
      activeLinkedEntities: [linkedTitanic],
    };
    const context = ContextEntityResolutionEngine.resolve(
      'What was its budget?',
      state,
    );
    const extraction = EntityExtractionEngine.extract({
      originalQuery: 'What was its budget?',
      resolvedQuery: context.rewrittenQuery,
      resolvedContextEntities: context.resolvedEntities,
      conversationContext: context.activeContext,
    });
    const result = await EntityLinkingService.link({
      originalQuery: 'What was its budget?',
      resolvedQuery: context.rewrittenQuery,
      extractedEntities: extraction.entities,
      conversationContext: context.activeContext,
    }, { movieLinker: noCatalogMatch });

    expect(result.entities).toContainEqual(linkedTitanic);
  });

  it('preserves the canonical anchor and relationship in MovieQueryIR', async () => {
    const query = 'Movies like Interstellar';
    const context = ContextEntityResolutionEngine.resolve(
      query,
      ConversationStateService.empty(),
    );
    const extraction = EntityExtractionEngine.extract({
      originalQuery: query,
      resolvedQuery: context.rewrittenQuery,
      resolvedContextEntities: context.resolvedEntities,
      conversationContext: context.activeContext,
    });
    const linking = await EntityLinkingService.link({
      originalQuery: query,
      resolvedQuery: context.rewrittenQuery,
      extractedEntities: extraction.entities,
      conversationContext: context.activeContext,
    }, { movieLinker: noCatalogMatch });
    const semantic = SemanticIntentEngine.understand({
      originalQuery: query,
      resolvedQuery: context.rewrittenQuery,
      conversationContext: context.activeContext,
      linkedEntities: linking.entities,
      linkedRelationships: linking.relationships,
    });
    const ir = MovieQueryIRCompiler.compile({
      originalQuery: query,
      resolvedQuery: context.rewrittenQuery,
      contextResolution: context,
      linkedEntities: linking.entities,
      semanticIntent: semantic,
    });

    expect(ir.task).toBe('SIMILAR_MOVIES');
    expect(ir.anchorMovie).toEqual({
      id: linking.entities[0]?.id,
      title: 'Interstellar',
    });
    expect(ir.relationships).toContainEqual(expect.objectContaining({
      relation: 'similar_to',
      object: linking.entities[0]?.id,
    }));
    expect(ir.primaryEntity?.resolvedId).toBe(linking.entities[0]?.id);
  });
});

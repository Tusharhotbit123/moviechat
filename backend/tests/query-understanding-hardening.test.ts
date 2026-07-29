import { describe, expect, it, vi } from 'vitest';
import { ConversationStateService } from '@/services/conversations';
import {
  EntityAliasDictionary,
  EntityExtractionEngine,
  EntityLinkingService,
  ReasoningPlanner,
  reasoningInputFrom,
  type ReasoningPlanGenerator,
} from '@/services/query-understanding';
import type { MovieQueryIR } from '@/interfaces';
import { PromptBudgeter } from '@/services/pipeline';

const extraction = (query: string) => EntityExtractionEngine.extract({
  originalQuery: query,
  resolvedQuery: query,
  resolvedContextEntities: [],
  conversationContext: {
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
  },
});

const ir = (property: string): MovieQueryIR => ({
  task: 'PROPERTY_LOOKUP',
  primaryEntity: {
    type: 'MOVIE',
    value: 'Interstellar',
    normalizedValue: 'Interstellar',
    confidence: 1,
  },
  secondaryEntities: [],
  property,
  properties: [property],
  section: property.toLocaleLowerCase(),
  constraints: {},
  relationships: [],
  conversation: { dependency: 'INDEPENDENT', resolvedReferences: [] },
  confidence: 1,
  originalQuery: 'question',
  normalizedQuery: 'question',
});

describe('canonical entity normalization', () => {
  it.each([
    ['Harry Potter movies', 'Harry Potter', 'FRANCHISE'],
    ['HP movies', 'Harry Potter', 'FRANCHISE'],
    ['Wizarding World', 'Harry Potter', 'FRANCHISE'],
    ['X Men', 'X-Men', 'FRANCHISE'],
    ['Xmen', 'X-Men', 'FRANCHISE'],
    ['LOTR', 'The Lord of the Rings', 'FRANCHISE'],
    ['The Rings Trilogy', 'The Lord of the Rings', 'FRANCHISE'],
    ['intersteller', 'Interstellar', 'MOVIE'],
    ['harry poter', 'Harry Potter', 'FRANCHISE'],
  ])('normalizes %s to %s', (surface, canonical, type) => {
    const result = extraction(surface);

    expect(result.entities).toEqual(expect.arrayContaining([
      expect.objectContaining({ normalizedValue: canonical, type }),
    ]));
    expect(result.matches[0]).toEqual(expect.objectContaining({
      rawText: expect.any(String) as string,
      normalizedText: expect.any(String) as string,
      matchedAlias: expect.any(String) as string,
      matchingRule: expect.stringMatching(/EXACT|ALIAS|FUZZY/) as string,
    }));
  });

  it('normalizes common property misspellings before semantic analysis', () => {
    expect(EntityAliasDictionary.normalizeQuery('relase date and budjet'))
      .toBe('release date and budget');
  });
});

describe('multi-stage entity linking', () => {
  it('links aliases before catalog similarity and records the rule', async () => {
    const result = await EntityLinkingService.link({
      originalQuery: 'HP movies',
      resolvedQuery: 'HP movies',
      extractedEntities: extraction('HP movies').entities,
      conversationContext: {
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
      },
    });

    expect(result.entities[0]).toMatchObject({
      title: 'Harry Potter',
      type: 'FRANCHISE',
      metadata: { linkedBy: 'ALIAS' },
    });
  });

  it('reuses a high-confidence linked conversation entity as final fallback', async () => {
    const state = ConversationStateService.empty();
    const contextual = {
      id: 'movie-1',
      type: 'MOVIE' as const,
      title: 'Interstellar',
      aliases: ['Intersteller'],
      confidence: 0.99,
      metadata: {},
    };
    const result = await EntityLinkingService.link({
      originalQuery: 'Interstellar',
      resolvedQuery: 'Interstellar',
      extractedEntities: [{
        type: 'MOVIE',
        value: 'Interstellar',
        normalizedValue: 'Interstellar',
        confidence: 0.99,
      }],
      conversationContext: {
        currentMovie: 'Interstellar',
        currentMovies: ['Interstellar'],
        currentFranchise: null,
        currentPeople: [],
        currentRecommendationList: [],
        currentComparison: [],
        currentGenre: null,
        currentTopic: 'MOVIE',
        previousSemanticFrame: state.lastQueryPlan,
        currentLinkedEntities: [contextual],
      },
    }, {
      movieLinker: {
        resolve: vi.fn().mockResolvedValue({
          resolved: false,
          needsClarification: false,
          confidence: 0,
          strategy: null,
          candidates: [],
        }),
      },
    });

    expect(result.entities[0]).toMatchObject({
      id: 'movie-1',
    });
  });
});

describe('planner bypass hardening', () => {
  it.each([
    'BUDGET', 'RUNTIME', 'BOX_OFFICE', 'AWARDS', 'CAST',
    'DIRECTOR', 'TIMELINE', 'FRANCHISE', 'SEQUELS', 'PREQUELS',
  ])('bypasses the LLM for deterministic property %s', async (property) => {
    const generate = vi.fn().mockRejectedValue(new Error('must not run'));
    const generator: ReasoningPlanGenerator = {
      generate,
    };
    const result = await ReasoningPlanner.plan(
      reasoningInputFrom(ir(property), {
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
      }),
      { generator },
    );

    expect(generate).not.toHaveBeenCalled();
    expect(result.reasoningType).toBe('DIRECT');
  });

  it('falls back after one invalid complex-planner response without retrying', async () => {
    const generate = vi.fn().mockResolvedValue('invalid');
    const generator: ReasoningPlanGenerator = {
      generate,
    };
    const complex = { ...ir('THEMES'), task: 'ANALYSIS' as const };
    const result = await ReasoningPlanner.plan(
      reasoningInputFrom(complex, {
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
      }),
      { generator },
    );

    expect(generate).toHaveBeenCalledOnce();
    expect(result.reasoningType).toBe('ANALYTICAL');
  });
});

describe('prompt evidence hardening', () => {
  it('caps evidence at five items and three sections with at least 50% reduction', () => {
    const evidence = Array.from({ length: 12 }, (_, index) => ({
      source: 'knowledge',
      movieId: 'movie-1',
      section: `section-${index % 4}`,
      score: 1 - index / 100,
      confidence: 0.9,
      text: `Distinct evidence item ${index} with enough content to estimate tokens.`,
      metadata: {},
      provenance: {
        title: 'Interstellar',
        wikipediaUrl: 'https://example.test',
        chunkId: `chunk-${index}`,
        documentId: 'document-1',
        retrievalScore: 1 - index / 100,
      },
    }));
    const result = PromptBudgeter.budget({
      model: 'test-model',
      messages: [{ role: 'system', content: 'Answer accurately.' }],
      evidence,
    });

    expect(result.evidence.length).toBeLessThanOrEqual(5);
    expect(new Set(result.evidence.map(({ section }) => section)).size)
      .toBeLessThanOrEqual(3);
    expect(result.promptReductionPercent).toBeGreaterThanOrEqual(50);
    expect(result.excludedEvidence.some(({ reason }) =>
      reason === 'ITEM_BUDGET' || reason === 'SECTION_BUDGET')).toBe(true);
  });
});

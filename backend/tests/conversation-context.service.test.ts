import { describe, expect, it } from 'vitest';
import type { ConversationState } from '@/interfaces/conversations';
import { Intent } from '@/interfaces/query-understanding';
import { ConversationContextService } from '@/services/conversations/conversation-context.service.js';
import { ConversationStateService } from '@/services/conversations/conversation-state.service.js';
import { QueryPreprocessingService } from '@/services/preprocessing';
import { QueryAnalysisEngine } from '@/services/query-understanding';

const state = (values: Partial<ConversationState>): ConversationState => ({
  ...ConversationStateService.empty(),
  ...values,
});

const resolve = (query: string, memory: Partial<ConversationState>) =>
  ConversationContextService.resolve(
    QueryPreprocessingService.process(query),
    state(memory),
  );

describe('ConversationContextService', () => {
  it('resolves a single movie pronoun', () => {
    const result = resolve('What is the budget of it?', {
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
    });

    expect(result.resolvedQuery).toBe('What is the budget of Interstellar?');
    expect(result.resolvedEntities).toEqual([
      expect.objectContaining({
        type: 'MOVIE',
        name: 'Interstellar',
        source: 'conversation_memory',
      }),
    ]);
    expect(result.confidence).toBe(0.98);
  });

  it('keeps the same active movie across chained implicit follow-ups', () => {
    const memory = {
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
    };

    expect(resolve('And box office collection?', memory).resolvedQuery).toBe(
      'And box office collection for Interstellar?',
    );
    expect(resolve('Who directed it?', memory).resolvedQuery).toBe(
      'Who directed Interstellar?',
    );
  });

  it.each([
    ['What is the budget of it?', Intent.MOVIE_FACT],
    ['And box office collection?', Intent.MOVIE_FACT],
    ['Who directed it?', Intent.ENTITY_INFO],
  ] as const)(
    'feeds an explicit movie entity into Query Analysis for "%s"',
    async (rawQuery, intent) => {
      const resolution = resolve(rawQuery, {
        activeMovie: 'Interstellar',
        activeMovies: ['Interstellar'],
      });
      const processed = QueryPreprocessingService.process(resolution.resolvedQuery);
      const analysis = await QueryAnalysisEngine.analyze(
        processed,
        {
          classifyIntent: async () => ({ label: intent, confidence: 0.96 }),
          classifyEmotion: async () => ({
            label: 'neutral',
            confidence: 0.9,
          }),
        },
        resolution,
      );

      expect(analysis.entities).toEqual([
        expect.objectContaining({
          type: 'MOVIE',
          normalizedValue: 'Interstellar',
        }),
      ]);
    },
  );

  it('does not keep a fully resolved follow-up classified as clarification', async () => {
    const rawQuery = 'What is the budget of it?';
    const resolution = resolve(rawQuery, {
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
    });
    const processed = QueryPreprocessingService.process(resolution.resolvedQuery);
    const analysis = await QueryAnalysisEngine.analyze(
      processed,
      {
        classifyIntent: async () => ({
          label: Intent.CLARIFICATION,
          confidence: 0.96,
        }),
        classifyEmotion: async () => ({
          label: 'neutral',
          confidence: 0.9,
        }),
      },
      resolution,
    );

    expect(analysis.intent).toBe(Intent.MOVIE_FACT);
    expect(analysis.entities[0]?.normalizedValue).toBe('Interstellar');
    expect(analysis.retrievalStrategy).toBe('HYBRID');
  });

  it('resolves plural movie references from comparison memory', () => {
    const result = resolve('Explain the plot of these movies.', {
      activeMovies: ['Interstellar', 'Oppenheimer'],
      comparisonEntities: ['Interstellar', 'Oppenheimer'],
      lastComparedMovies: ['Interstellar', 'Oppenheimer'],
    });

    expect(result.resolvedQuery).toBe(
      'Explain the plot of Interstellar and Oppenheimer.',
    );
    expect(result.resolvedEntities.map(({ name }) => name)).toEqual([
      'Interstellar',
      'Oppenheimer',
    ]);
  });

  it('resolves ordered references against the current comparison', () => {
    const memory = {
      activeMovies: ['Arrival', 'Contact'],
      comparisonEntities: ['Arrival', 'Contact'],
      lastComparedMovies: ['Arrival', 'Contact'],
    };

    expect(resolve('Tell me more about the first.', memory).resolvedQuery).toBe(
      'Tell me more about Arrival.',
    );
    expect(resolve('Was the second film successful?', memory).resolvedQuery).toBe(
      'Was Contact successful?',
    );
  });

  it('resolves singular and plural people deterministically', () => {
    expect(
      resolve('What awards did he win?', {
        activePeople: ['Christopher Nolan'],
      }).resolvedQuery,
    ).toBe('What awards did Christopher Nolan win?');
    expect(
      resolve('What films did they direct?', {
        activePeople: ['Christopher Nolan', 'Steven Spielberg'],
      }).resolvedQuery,
    ).toBe('What films did Christopher Nolan and Steven Spielberg direct?');
    expect(
      resolve('What else did they direct?', {
        activePeople: ['Christopher Nolan', 'Steven Spielberg'],
      }).resolvedQuery,
    ).toBe('What else did Christopher Nolan and Steven Spielberg direct?');
  });

  it('resolves role-specific references before generic movie pronouns', () => {
    const memory = {
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
      activePeople: ['Christopher Nolan'],
      recentlyMentionedEntities: [
        { type: 'DIRECTOR' as const, name: 'Christopher Nolan' },
      ],
    };

    expect(resolve('What else did that director make?', memory).resolvedQuery).toBe(
      'What else did Christopher Nolan make?',
    );
    expect(resolve("What is that director's style?", memory).resolvedQuery).toBe(
      "What is Christopher Nolan's style?",
    );
  });

  it('preserves a resolved person type in Query Analysis', async () => {
    const rawQuery = 'What awards did he win?';
    const resolution = resolve(rawQuery, {
      activePeople: ['Christopher Nolan'],
    });
    const processed = QueryPreprocessingService.process(resolution.resolvedQuery);
    const analysis = await QueryAnalysisEngine.analyze(
      processed,
      {
        classifyIntent: async () => ({
          label: Intent.ENTITY_INFO,
          confidence: 0.96,
        }),
        classifyEmotion: async () => ({
          label: 'neutral',
          confidence: 0.9,
        }),
      },
      resolution,
    );

    expect(analysis.entities).toEqual([
      expect.objectContaining({
        type: 'PERSON',
        normalizedValue: 'Christopher Nolan',
      }),
    ]);
  });

  it('resolves franchise, sequel, and prequel references', () => {
    const memory = {
      activeFranchise: 'The Dark Knight',
      activeFranchises: ['The Dark Knight'],
    };

    expect(resolve('What about the sequel?', memory)).toMatchObject({
      resolvedQuery: 'What about sequel to The Dark Knight?',
      resolvedConstraints: { relationship: 'sequel' },
    });
    expect(resolve('And the prequel?', memory)).toMatchObject({
      resolvedQuery: 'And prequel to The Dark Knight?',
      resolvedConstraints: { relationship: 'prequel' },
    });
  });

  it('uses the current franchise instead of stale franchise history', () => {
    expect(
      resolve('What about the sequel?', {
        activeFranchise: 'Dune',
        activeFranchises: ['Dune', 'The Dark Knight'],
      }).resolvedQuery,
    ).toBe('What about sequel to Dune?');
  });

  it('preserves the active movie as a recommendation seed', () => {
    const result = resolve('What are similar movies?', {
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
    });

    expect(result.resolvedQuery).toBe('What are movies similar to Interstellar?');
    expect(result.recommendationSeedMovie).toBe('Interstellar');
    expect(result.resolvedConstraints).toMatchObject({
      recommendationSeedMovie: 'Interstellar',
    });
  });

  it('carries recommendation constraints without resolving request-level "it" as a movie', async () => {
    const result = resolve('It should also have romance.', {
      activeMovie: 'Alien',
      activeMovies: ['Alien'],
      previousTask: 'MOVIE_RECOMMENDATION',
      previousConstraints: { genre: ['Horror'] },
    });

    expect(result.resolvedQuery).toBe('It should also have romance.');
    expect(result.resolvedConstraints).toEqual({ genre: ['Horror'] });
    expect(result.conversationReferences).toEqual([]);

    const analysis = await QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process(result.resolvedQuery),
      {
        classifyIntent: async () => ({
          label: Intent.RECOMMENDATION,
          confidence: 0.96,
        }),
        classifyEmotion: async () => ({ label: 'neutral', confidence: 0.9 }),
      },
      result,
    );
    expect(analysis.constraints.genre).toEqual(['Horror', 'Romance']);
    expect(analysis.entities).toEqual([]);
  });

  it('resolves the remembered side of a comparison before analysis', async () => {
    const resolution = resolve('Compare it with Oppenheimer.', {
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
    });
    const processed = QueryPreprocessingService.process(resolution.resolvedQuery);
    const analysis = await QueryAnalysisEngine.analyze(
      processed,
      {
        classifyIntent: async () => ({
          label: Intent.COMPARISON,
          confidence: 0.96,
        }),
        classifyEmotion: async () => ({
          label: 'neutral',
          confidence: 0.9,
        }),
      },
      resolution,
    );

    expect(resolution.resolvedQuery).toBe('Compare Interstellar with Oppenheimer.');
    expect(analysis.entities.map(({ normalizedValue }) => normalizedValue)).toEqual(
      expect.arrayContaining(['Interstellar', 'Oppenheimer']),
    );
  });

  it('marks a singular reference as ambiguous when multiple movies are active', () => {
    const result = resolve('What is its budget?', {
      activeMovie: null,
      activeMovies: ['Interstellar', 'Oppenheimer'],
      comparisonEntities: ['Interstellar', 'Oppenheimer'],
    });

    expect(result.resolvedEntities).toEqual([]);
    expect(result.conversationReferences).toEqual([
      expect.objectContaining({ status: 'AMBIGUOUS' }),
    ]);
    expect(result.confidence).toBe(0.25);
  });

  it('routes an ambiguous reference to clarification instead of retrieval', async () => {
    const rawQuery = 'What is its budget?';
    const resolution = resolve(rawQuery, {
      activeMovie: null,
      activeMovies: ['Interstellar', 'Oppenheimer'],
      comparisonEntities: ['Interstellar', 'Oppenheimer'],
    });
    const analysis = await QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process(rawQuery),
      {
        classifyIntent: async () => ({
          label: Intent.MOVIE_FACT,
          confidence: 0.96,
        }),
        classifyEmotion: async () => ({
          label: 'neutral',
          confidence: 0.9,
        }),
      },
      resolution,
    );

    expect(analysis).toMatchObject({
      intent: Intent.CLARIFICATION,
      task: 'FOLLOW_UP_CONVERSATION',
      retrievalStrategy: 'MEMORY',
      confidence: 0.25,
      entities: [],
    });
  });

  it('leaves impossible references unresolved instead of guessing', () => {
    const result = resolve('Who directed it?', {});

    expect(result.resolvedQuery).toBe('Who directed it?');
    expect(result.resolvedEntities).toEqual([]);
    expect(result.conversationReferences).toEqual([
      expect.objectContaining({
        reference: 'it',
        status: 'UNRESOLVED',
      }),
    ]);
    expect(result.confidence).toBe(0);
  });
});

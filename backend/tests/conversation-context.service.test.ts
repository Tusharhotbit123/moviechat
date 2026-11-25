import { describe, expect, it } from 'vitest';
import type { ConversationContextEntry } from '@/interfaces/conversations';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import { ConversationContextService } from '@/services/chat/conversation/conversation-context.service.js';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { NlpQueryAnalyzer } from '@/services/chat/query-understanding/nlp-query-analyzer.service.js';

const entry = (
  entities: ConversationContextEntry['entities'] = [],
  groups: ConversationContextEntry['groups'] = [],
): ConversationContextEntry => ({ entities, groups, carryover: null });

const resolve = (query: string, stack: readonly ConversationContextEntry[] = []) =>
  ConversationContextService.resolve(
    QueryPreprocessingService.process(query),
    NlpQueryAnalyzer.analyze(query),
    stack,
  );

describe('ConversationContextService', () => {
  it('resolves a current-sentence reference before memory', () => {
    const result = resolve(
      'Tell me about Wolverine and his relationship with the X-Men.',
      [entry([{ type: 'DIRECTOR', name: 'Christopher Nolan', role: 'director' }])],
    );

    expect(result.resolvedQuery).toBe(
      "Tell me about Wolverine and Wolverine's relationship with the X-Men.",
    );
  });

  it('resolves from the immediately previous successful turn', () => {
    const result = resolve('What did he direct?', [
      entry([{ type: 'DIRECTOR', name: 'Christopher Nolan', role: 'director' }]),
    ]);

    expect(result.status).toBe('RESOLVED');
    expect(result.resolvedQuery).toBe('What did Christopher Nolan direct?');
  });

  it('resolves a singular movie reference from the latest turn', () => {
    const result = resolve('Who directed it?', [
      entry([{ type: 'MOVIE', name: 'The Dark Knight', role: 'movie' }]),
    ]);

    expect(result.resolvedQuery).toBe('Who directed The Dark Knight?');
  });

  it('stores single movie, character, and person context entries', () => {
    const understanding = (type: 'MOVIE' | 'CHARACTER' | 'PERSON', name: string) => ({
      intent: Intent.ENTITY_INFO,
      task: 'METADATA_QUERY' as const,
      filters: {},
      entities: [{ type, name }],
    });

    expect(
      ConversationContextService.createEntry(understanding('MOVIE', 'The Dark Knight')),
    ).toEqual(entry([{ type: 'MOVIE', name: 'The Dark Knight', role: 'movie' }]));
    expect(
      ConversationContextService.createEntry(understanding('CHARACTER', 'Wolverine')),
    ).toEqual(entry([{ type: 'CHARACTER', name: 'Wolverine', role: 'character' }]));
    expect(
      ConversationContextService.createEntry(
        understanding('PERSON', 'Christopher Nolan'),
      ),
    ).toEqual(entry([{ type: 'PERSON', name: 'Christopher Nolan', role: 'person' }]));
  });

  it('resolves character pronouns from persisted character context', () => {
    const stack = [entry([{ type: 'CHARACTER', name: 'Wolverine', role: 'character' }])];

    expect(resolve('What is his origin?', stack).resolvedQuery).toBe(
      "What is Wolverine's origin?",
    );
    expect(resolve('What did he do?', stack).resolvedQuery).toBe(
      'What did Wolverine do?',
    );
  });

  it('prefers the newest compatible context entry', () => {
    const result = resolve('What did he do?', [
      entry([{ type: 'CHARACTER', name: 'Wolverine', role: 'character' }]),
      entry([{ type: 'DIRECTOR', name: 'Christopher Nolan', role: 'director' }]),
    ]);

    expect(result.resolvedQuery).toBe('What did Wolverine do?');
  });

  it('prefers a compatible current-turn entity over Nolan history', () => {
    const result = resolve(
      'Wolverine and his relationship with the X-Men. What did he do?',
      [entry([{ type: 'DIRECTOR', name: 'Christopher Nolan', role: 'director' }])],
    );

    expect(result.resolvedQuery).toBe(
      "Wolverine and Wolverine's relationship with the X-Men. What did Wolverine do?",
    );
  });

  it('does not resurrect stale context beyond the six-turn bound', () => {
    const recent = Array.from({ length: 6 }, (_, index) =>
      entry([{ type: 'MOVIE', name: `Movie ${index}`, role: 'movie' }]),
    );
    const result = resolve('What did he direct?', [
      ...recent,
      entry([{ type: 'DIRECTOR', name: 'Christopher Nolan', role: 'director' }]),
    ]);

    expect(result.status).toBe('UNRESOLVED');
    expect(result.resolvedQuery).toBe('What did he direct?');
  });

  it('enforces entity-type compatibility', () => {
    const result = resolve('What did he direct?', [
      entry([{ type: 'MOVIE', name: 'Inception', role: 'movie' }]),
    ]);

    expect(result.status).toBe('UNRESOLVED');
    expect(result.resolvedQuery).toBe('What did he direct?');
  });

  it('resolves plural references only from plural groups', () => {
    const result = resolve('What did they win?', [
      entry(
        [],
        [
          {
            type: 'MOVIE',
            kind: 'comparison',
            members: ['Inception', 'Interstellar'],
          },
        ],
      ),
    ]);

    expect(result.resolvedQuery).toBe('What did Inception and Interstellar win?');
  });

  it('preserves a comparison group for a comparison operation', () => {
    const result = resolve('Which one was released first?', [
      entry(
        [],
        [
          {
            type: 'MOVIE',
            kind: 'comparison',
            members: ['Inception', 'Interstellar'],
          },
        ],
      ),
    ]);

    expect(result.status).toBe('RESOLVED');
    expect(result.conversationReferences[0]?.resolvedTo).toEqual([
      'Inception',
      'Interstellar',
    ]);
    expect(result.resolvedQuery).toBe('Inception and Interstellar was released first?');
  });

  it('never selects the first recommendation result', () => {
    const result = resolve('What was that movie about?', [
      entry(
        [],
        [
          {
            type: 'MOVIE',
            kind: 'recommendation',
            members: ['Arrival', 'Contact'],
          },
        ],
      ),
    ]);

    expect(result.status).toBe('AMBIGUOUS');
  });

  it('uses preserved comparison ordering for ordinal references', () => {
    const stack = [
      entry(
        [],
        [
          {
            type: 'MOVIE',
            kind: 'comparison',
            members: ['Arrival', 'Contact'],
          },
        ],
      ),
    ];

    expect(resolve('Tell me about the first one.', stack).resolvedQuery).toBe(
      'Tell me about Arrival.',
    );
    expect(resolve('Tell me about the second one.', stack).resolvedQuery).toBe(
      'Tell me about Contact.',
    );
    expect(resolve('Tell me about the latter.', stack).resolvedQuery).toBe(
      'Tell me about Contact.',
    );
  });

  it('rewrites possessives correctly', () => {
    const result = resolve('What was his role?', [
      entry([{ type: 'ACTOR', name: 'James Marsden', role: 'actor' }]),
    ]);

    expect(result.resolvedQuery).toBe("What was James Marsden's role?");
  });

  it('resolves multiple references independently', () => {
    const result = resolve('What was his role in that movie?', [
      entry([
        { type: 'ACTOR', name: 'Leonardo DiCaprio', role: 'actor' },
        { type: 'MOVIE', name: 'Inception', role: 'movie' },
      ]),
    ]);

    expect(result.resolvedQuery).toBe("What was Leonardo DiCaprio's role in Inception?");
  });

  it('stores ordered comparison and recommendation groups without an active result', () => {
    const comparison = ConversationContextService.createEntry({
      intent: Intent.COMPARISON,
      task: 'MOVIE_COMPARISON',
      filters: {},
      entities: [
        { type: 'MOVIE', name: 'Inception' },
        { type: 'MOVIE', name: 'Interstellar' },
      ],
    } satisfies QueryUnderstanding);
    const recommendation = ConversationContextService.createEntry({
      entities: [
        { type: 'MOVIE', name: 'Arrival' },
        { type: 'MOVIE', name: 'Contact' },
      ],
      filters: {},
      task: 'MOVIE_RECOMMENDATION',
      intent: Intent.RECOMMENDATION,
    } satisfies QueryUnderstanding);

    expect(comparison?.groups[0]?.members).toEqual(['Inception', 'Interstellar']);
    expect(recommendation?.groups[0]).toMatchObject({
      kind: 'recommendation',
      members: ['Arrival', 'Contact'],
    });
    expect(recommendation?.entities).toEqual([]);
  });
});

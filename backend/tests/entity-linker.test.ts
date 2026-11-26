import { describe, expect, it } from 'vitest';
import { Intent } from '@/interfaces/query-understanding';
import { ConversationContextService } from '@/services/chat/conversation/conversation-context.service.js';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import {
  buildGazetteer,
  linkExtraction,
} from '@/services/chat/query-understanding/entity-linker.service.js';
import { QueryUnderstandingService } from '@/services/chat/query-understanding/query-understanding.service.js';

const movie = (id: string, title: string, releaseYear = 2000) => ({
  id,
  title,
  originalTitle: null,
  releaseYear,
  aliases: [],
});

const gazetteer = buildGazetteer({
  movies: [
    movie('interstellar', 'Interstellar', 2014),
    movie('space-odyssey', '2001: A Space Odyssey', 1968),
    movie('english-patient', 'The English Patient', 1996),
    movie('it', 'It', 2017),
    movie('her', 'Her', 2013),
    movie('up', 'Up', 2009),
    movie('1917', '1917', 2019),
    movie('aliens', 'Aliens', 1986),
    movie('percy', 'Percy Jackson & the Olympians: The Lightning Thief', 2010),
  ],
  people: [
    { name: 'Christopher Nolan', roles: ['DIRECTOR', 'WRITER'] },
    { name: 'Tom Hanks', roles: ['ACTOR'] },
    { name: '* Don Hahn', roles: ['PRODUCER'] },
  ],
});

const link = (query: string) => linkExtraction(query, gazetteer);
const movieNames = (query: string) =>
  link(query)
    .entities.filter(({ type }) => type === 'MOVIE')
    .map(({ name }) => name);

describe('entity linker', () => {
  it('links lowercase titles to catalog movies', () => {
    expect(link('tell me about interstellar').entities).toContainEqual(
      expect.objectContaining({
        type: 'MOVIE',
        name: 'Interstellar',
        movieId: 'interstellar',
      }),
    );
  });

  it('matches titles with punctuation and "&" written as "and"', () => {
    expect(
      movieNames('percy jackson and the olympians the lightning thief cast'),
    ).toEqual(['Percy Jackson & the Olympians: The Lightning Thief']);
  });

  it('does not turn years or languages inside titles into filters', () => {
    expect(link('Tell me about 2001: A Space Odyssey').filters).toEqual({});
    expect(link('who starred in the english patient').filters).toEqual({});
  });

  it('keeps real year and language constraints', () => {
    expect(link('hindi movies from 2012').filters).toEqual({
      language: 'Hindi',
      year: 2012,
    });
  });

  it('links risky one-word titles only with a cue or mid-sentence capital', () => {
    expect(movieNames('what is the movie 1917 about')).toEqual(['1917']);
    expect(movieNames('tell me about the movie up')).toEqual(['Up']);
    expect(movieNames('Who directed It?')).toEqual(['It']);
    expect(movieNames('is it good')).toEqual([]);
    expect(movieNames('what did her character want')).toEqual([]);
    expect(movieNames('best movies of 1917')).toEqual([]);
  });

  it('ignores lowercase single-word titles inside long descriptions', () => {
    expect(movieNames('a linguist communicates with aliens about time')).toEqual([]);
    expect(movieNames('what is aliens about')).toEqual(['Aliens']);
  });

  it('confirms pattern people against the catalog and adds director filters', () => {
    expect(link('movies directed by christopher nolan').filters).toEqual({
      director: 'Christopher Nolan',
    });
    expect(link('movies starring Tom Hanks').filters).toEqual({ actor: 'Tom Hanks' });
    expect(link('movies with Batman').filters).toEqual({});
  });

  it('strips infobox bullet prefixes from people names', () => {
    expect(link('films produced by don hahn').entities).toContainEqual(
      expect.objectContaining({ type: 'PERSON', name: 'Don Hahn' }),
    );
  });
});

describe('conversation resolution with linked titles', () => {
  const resolve = (query: string) =>
    ConversationContextService.resolve(
      QueryPreprocessingService.process(query),
      link(query),
      [],
    );

  it('does not treat pronoun-like titles as references', () => {
    expect(resolve('Who directed It?').status).toBe('RESOLVED');
    expect(resolve('what is the film Her about').status).toBe('RESOLVED');
  });

  it('leaves dangling pronouns alone in self-contained questions', () => {
    const result = resolve(
      'a man with memory loss uses tattoos and polaroids to hunt his wife killer',
    );

    expect(result.status).toBe('RESOLVED');
    expect(result.pendingClarification).toBeNull();
  });

  it('still asks for clarification when the pronoun is the subject', () => {
    expect(resolve('What did he direct?').status).toBe('UNRESOLVED');
    expect(resolve('How many movies did he direct?').status).toBe('UNRESOLVED');
  });
});

describe('query understanding intent guard', () => {
  const understand = (query: string, intent: Intent) =>
    QueryUnderstandingService.understand(
      QueryPreprocessingService.process(query),
      { classifyIntent: async () => intent },
      undefined,
      link(query),
    );

  it('does not route substantive questions to small talk', async () => {
    expect(
      (
        await understand(
          'a rat who dreams of becoming a chef in paris',
          Intent.GENERAL_CHAT,
        )
      ).intent,
    ).toBe(Intent.MOVIE_FACT);
    expect(
      (await understand('Was interstellar a hit?', Intent.CLARIFICATION)).intent,
    ).toBe(Intent.MOVIE_FACT);
  });

  it('keeps answer-style instructions as small talk', async () => {
    expect(
      (
        await understand(
          'Please avoid spoilers and keep answers short.',
          Intent.GENERAL_CHAT,
        )
      ).intent,
    ).toBe(Intent.GENERAL_CHAT);
  });

  it('keeps greetings as small talk', async () => {
    expect((await understand('hi there, how are you?', Intent.GENERAL_CHAT)).intent).toBe(
      Intent.GENERAL_CHAT,
    );
  });
});

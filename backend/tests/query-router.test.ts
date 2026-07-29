import { describe, expect, it } from 'vitest';
import { QueryRouter } from '@/services/query-understanding';

describe('QueryRouter', () => {
  it.each([
    ['Hi', 'GENERAL_CHAT'],
    ['Hi, how are you?', 'GENERAL_CHAT'],
    ['Who are you?', 'GENERAL_CHAT'],
    ['Favourite movie', 'GENERAL_CHAT'],
    ['How does this app work?', 'META'],
    ['Capabilities', 'META'],
    ['Who directed Interstellar?', 'MOVIE_KNOWLEDGE'],
    ['Recommend a good sci-fi movie', 'RECOMMENDATIONS'],
    ['Top horror movies', 'RECOMMENDATIONS'],
    ['Good sci-fi', 'RECOMMENDATIONS'],
    ['Family movies', 'RECOMMENDATIONS'],
    ['Compare Inception and Tenet', 'COMPARISON'],
    ['Interstellar vs The Core', 'COMPARISON'],
    ['Find movies like Arrival', 'DISCOVERY'],
    ['Movies with astronauts', 'DISCOVERY'],
  ] as const)('routes %s to %s', (query, capability) => {
    expect(QueryRouter.route(query)).toMatchObject({ capability });
  });
});

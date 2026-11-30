import { describe, expect, it } from 'vitest';
import { type CatalogTitle, matchMovies, movieByTitle } from '@/repositories/catalog';

const movie = (title: string, year: number, names: string[] = [title]): CatalogTitle => ({
  movieId: `${title}-${year}`,
  title,
  year,
  names,
});

const catalog: CatalogTitle[] = [
  movie('Inception', 2010),
  movie('Casablanca', 1942),
  movie('Dune', 1984),
  movie('Dune', 2021),
  movie('The Godfather', 1972),
  movie('The Godfather Part II', 1974),
  movie('The Dark Knight', 2008),
  movie('It', 2017),
  movie('Up', 2009),
  movie('1917', 2019),
  movie('Bee Movie', 2007),
  movie('Sholay', 1975),
  movie('WALL-E', 2008),
  movie('Mulan', 1998),
  movie('Sicario', 2015),
  movie('Interstellar', 2014),
];

const titles = (question: string) =>
  matchMovies(question, catalog).map(({ movieId }) => movieId);

describe('matchMovies', () => {
  it('matches exact titles on word boundaries', () => {
    expect(titles('Who directed Inception?')).toEqual(['Inception-2010']);
    expect(titles('Sholay ka director kaun hai?')).toEqual(['Sholay-1975']);
    expect(titles('tell me about wall e')).toEqual(['WALL-E-2008']);
  });

  it('allows a leading article to be left out', () => {
    expect(titles('who is the villain in dark knight')).toEqual(['The Dark Knight-2008']);
  });

  it('prefers the longer title and reads roman numerals as digits', () => {
    expect(titles('Who directed The Godfather Part 2?')).toEqual([
      'The Godfather Part II-1974',
    ]);
    expect(titles('Who directed The Godfather?')).toEqual(['The Godfather-1972']);
  });

  it('fixes one typo in a long word, but not short look-alikes', () => {
    expect(titles('who directed Inecption')).toEqual(['Inception-2010']);
    expect(titles('who directed casalbanca')).toEqual(['Casablanca-1942']);
    expect(titles('who directed the movie')).toEqual([]);
  });

  it('keeps every remake unless a year picks one', () => {
    expect(titles('Who directed Dune?')).toEqual(['Dune-1984', 'Dune-2021']);
    expect(titles('Who directed Dune (1984)?')).toEqual(['Dune-1984']);
  });

  it('needs a cue for short common-word and numeric titles', () => {
    expect(titles('Who directed It?')).toEqual(['It-2017']);
    expect(titles('what is it about')).toEqual([]);
    expect(titles('Tell me about the movie Up')).toEqual(['Up-2009']);
    expect(titles('What happened in 1917?')).toEqual([]);
    expect(titles('Who directed the film 1917?')).toEqual(['1917-2019']);
  });

  it('returns at most three movies, in question order', () => {
    expect(titles('Compare Casablanca, Inception, Sholay and The Dark Knight')).toEqual([
      'Casablanca-1942',
      'Inception-2010',
      'Sholay-1975',
    ]);
  });

  it('never reads a person name as a title typo, and needs ≥ 8 letters for 2 edits', () => {
    const people = new Set(['christopher', 'nolan', 'leonardo', 'dicaprio']);
    const question =
      'Which 2010 film did Christopher Nolan direct starring Leonardo DiCaprio?';

    expect(matchMovies(question, catalog, people)).toEqual([]);
    // Even without the people list, "nolan" → "Mulan" needs 2 edits on a 5-letter word.
    expect(titles('That 2010 science fiction movie by Christopher Nolan')).toEqual([]);
    expect(titles('movies like intersteller')).toEqual(['Interstellar-2014']);
  });
});

describe('movieByTitle', () => {
  it('finds the movie the model asked for, the year picking the remake', () => {
    expect(movieByTitle('It', null, catalog)?.movieId).toBe('It-2017');
    expect(movieByTitle('Dune', 1984, catalog)?.movieId).toBe('Dune-1984');
    expect(movieByTitle('Dark Knight', 2008, catalog)?.movieId).toBe(
      'The Dark Knight-2008',
    );
    expect(movieByTitle('Zootopia 7', null, catalog)).toBeNull();
  });
});

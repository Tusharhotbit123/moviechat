import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QueryNormalizer } from './queryNormalizer.service.js';

const normalize = (query: string) => QueryNormalizer.normalize(query);

describe('QueryNormalizer.normalize', () => {

  it('returns an empty string for an empty query', () => {

    assert.equal(normalize(''), '');

  });

  it('trims the ends and collapses inner whitespace, including tabs and newlines', () => {

    assert.equal(normalize('  who \t directed\n\n dune  '), 'who directed dune');

  });

  it('maps look-alike Unicode forms to their standard form (NFKC)', () => {

    assert.equal(normalize('Ｄｕｎｅ ﬁlm'), 'dune film');

  });

  it('removes invisible zero-width characters', () => {

    assert.equal(normalize('inter​stellar﻿'), 'interstellar');

  });

  it('turns curly quotes and long dashes into plain characters', () => {

    assert.equal(normalize('“Dune” — Part Two'), '"dune" - part two');

  });

  it('lowercases the text', () => {

    assert.equal(normalize('WHO Directed Inception'), 'who directed inception');

  });

  it('expands known contractions, with straight or curly apostrophes', () => {

    assert.equal(normalize('I didn\'t get why it’s called that'), 'i did not get why it is called that');

  });

  it('leaves possessives and unknown contractions as typed', () => {

    assert.equal(normalize('Ocean\'s Eleven'), 'ocean\'s eleven');

  });

  it('keeps slang as typed, since expanding it adds noise words to the search', () => {

    assert.equal(normalize('lol btw u know imo'), 'lol btw u know imo');

  });

  it('collapses a letter repeated three or more times, but keeps real double letters', () => {

    assert.equal(normalize('sooo cool'), 'so cool');

  });

  it('over-collapses a stretched word whose real spelling has a double letter (known limitation)', () => {

    // TODO: "goooood" becomes "god", not "good"; the rule keeps one letter. Harmless for search today, wrong in principle.
    assert.equal(normalize('goooood'), 'god');

  });

  it('collapses repeated punctuation, an ellipsis, and repeated emoji', () => {

    assert.equal(normalize('really?? wow!!! wait… 🍿🍿 🍿'), 'really? wow! wait. 🍿');

  });

  it('keeps accents; title matching and keyword terms fold them later', () => {

    assert.equal(normalize('Amélie'), 'amélie');

  });

});

import { describe, expect, it } from 'vitest';
import {
  detectLanguage,
  emptyContext,
  expandContractions,
  expandSlang,
  extractFeatures,
  normalizeCharacters,
  normalizeLowercase,
  normalizeRepeatedCharacters,
  normalizeUnicode,
  normalizeWhitespace,
  splitSentences,
  tokenize,
  validateInput,
} from '@/services/chat/preprocessing';

describe('deterministic query processors', () => {
  it('validates input bounds immutably', () => {
    const input = emptyContext('valid');
    expect(validateInput(input)).not.toBe(input);
    expect(() => validateInput(emptyContext(''))).toThrow(
      'Query must not be empty',
    );
  });

  it('normalizes Unicode with NFKC and preserves originalQuery', () => {
    const context = normalizeUnicode(emptyContext('Ａ café'));
    expect(context.normalizedQuery).toBe('A café');
    expect(context.originalQuery).toBe('Ａ café');
  });

  it('normalizes repeated whitespace', () => {
    expect(
      normalizeWhitespace(emptyContext('  one \n\t two  ')).normalizedQuery,
    ).toBe('one two');
  });

  it('normalizes quotes, dashes, ellipses, and invisible characters', () => {
    const result = normalizeCharacters(emptyContext('“one”\u200B—two…'));
    expect(result.normalizedQuery).toBe('"one"-two...');
  });

  it('normalizes lowercase', () => {
    expect(normalizeLowercase(emptyContext('HeLLo')).normalizedQuery).toBe(
      'hello',
    );
  });

  it('expands known contractions', () => {
    expect(
      expandContractions(emptyContext("i'm ready, can't wait")).normalizedQuery,
    ).toBe('i am ready, cannot wait');
  });

  it('expands whole-word slang', () => {
    expect(expandSlang(emptyContext('idk btw thx')).normalizedQuery).toBe(
      'i do not know by the way thanks',
    );
  });

  it('collapses three or more repeated letters', () => {
    expect(
      normalizeRepeatedCharacters(emptyContext('heyyyy coool')).normalizedQuery,
    ).toBe('hey col');
  });

  it('tokenizes words, email, numbers, URL, and emoji without punctuation noise', () => {
    const result = tokenize(emptyContext('mail a@b.com; see https://x.dev 42 😊!'));
    expect(result.tokens).toEqual([
      'mail',
      'a@b.com',
      'see',
      'https://x.dev',
      '42',
      '😊',
    ]);
  });

  it('splits sentences', () => {
    expect(
      splitSentences(emptyContext('one. two? three!')).sentences,
    ).toEqual(['one.', 'two?', 'three!']);
  });

  it('extracts structural metadata and flags only', () => {
    const base = {
      ...emptyContext('Email a@b.com? Visit https://x.dev with 2 😊 `code`'),
      tokens: ['Email', 'a@b.com', '?', 'Visit', 'https://x.dev', 'with', '2', '😊'],
      sentences: ['Email a@b.com?', 'Visit https://x.dev with 2 😊 `code`'],
    };
    const result = extractFeatures(base);
    expect(result.metadata).toMatchObject({
      tokenCount: 8,
      sentenceCount: 2,
      urlCount: 1,
      emailCount: 1,
      emojiCount: 1,
      numberCount: 1,
    });
    expect(result.flags).toMatchObject({
      isQuestion: true,
      hasUrls: true,
      hasEmails: true,
      hasEmojis: true,
      hasNumbers: true,
      hasCode: true,
      hasPunctuation: true,
    });
  });

  it('detects language from Unicode scripts', () => {
    expect(detectLanguage(emptyContext('नमस्ते')).language).toBe('hi');
    expect(detectLanguage(emptyContext('123 😊')).language).toBe('und');
  });
});

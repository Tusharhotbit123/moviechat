import { describe, expect, it } from 'vitest';
import {
  emptyContext,
  expandContractions,
  expandSlang,
  normalizeCharacters,
  normalizeLowercase,
  normalizeRepeatedCharacters,
  normalizeUnicode,
  normalizeWhitespace,
  tokenize,
  validateInput,
} from '@/services/chat/preprocessing';

describe('deterministic query processors', () => {
  it('validates input bounds immutably', () => {
    const input = emptyContext('valid');
    expect(validateInput(input)).not.toBe(input);
    expect(() => validateInput(emptyContext(''))).toThrow('Query must not be empty');
  });

  it('normalizes Unicode with NFKC and preserves originalQuery', () => {
    const context = normalizeUnicode(emptyContext('Ａ café'));
    expect(context.normalizedQuery).toBe('A café');
    expect(context.originalQuery).toBe('Ａ café');
  });

  it('normalizes repeated whitespace', () => {
    expect(normalizeWhitespace(emptyContext('  one \n\t two  ')).normalizedQuery).toBe(
      'one two',
    );
  });

  it('normalizes quotes, dashes, ellipses, and invisible characters', () => {
    const result = normalizeCharacters(emptyContext('“one”\u200B—two…'));
    expect(result.normalizedQuery).toBe('"one"-two...');
  });

  it('normalizes lowercase', () => {
    expect(normalizeLowercase(emptyContext('HeLLo')).normalizedQuery).toBe('hello');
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

  it('keeps only word and number tokens as semantic tokens', () => {
    const result = tokenize(emptyContext('mail a@b.com; see https://x.dev 42 😊!'));
    expect(result.semanticTokens).toEqual(['mail', 'see', '42']);
  });
});

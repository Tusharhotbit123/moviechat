import { describe, expect, it } from 'vitest';
import {
  CharacterNormalizer,
  ContractionExpander,
  FeatureExtractor,
  InputValidationProcessor,
  LanguageDetector,
  LowercaseNormalizer,
  RepeatedCharacterNormalizer,
  SentenceSplitter,
  SlangExpander,
  Tokenizer,
  UnicodeNormalizer,
  WhitespaceNormalizer,
  emptyContext,
} from '@/services/preprocessing';

describe('deterministic query processors', () => {
  it('validates input bounds immutably', () => {
    const input = emptyContext('valid');
    expect(new InputValidationProcessor().process(input)).not.toBe(input);
    expect(() => new InputValidationProcessor().process(emptyContext(''))).toThrow(
      'Query must not be empty',
    );
  });

  it('normalizes Unicode with NFKC and preserves originalQuery', () => {
    const context = new UnicodeNormalizer().process(emptyContext('Ａ café'));
    expect(context.normalizedQuery).toBe('A café');
    expect(context.originalQuery).toBe('Ａ café');
  });

  it('normalizes repeated whitespace', () => {
    expect(
      new WhitespaceNormalizer().process(emptyContext('  one \n\t two  '))
        .normalizedQuery,
    ).toBe('one two');
  });

  it('normalizes quotes, dashes, ellipses, and invisible characters', () => {
    const result = new CharacterNormalizer().process(emptyContext('“one”\u200B—two…'));
    expect(result.normalizedQuery).toBe('"one"-two...');
  });

  it('normalizes lowercase', () => {
    expect(new LowercaseNormalizer().process(emptyContext('HeLLo')).normalizedQuery).toBe(
      'hello',
    );
  });

  it('expands known contractions', () => {
    expect(
      new ContractionExpander().process(emptyContext("i'm ready, can't wait"))
        .normalizedQuery,
    ).toBe('i am ready, cannot wait');
  });

  it('expands whole-word slang', () => {
    expect(new SlangExpander().process(emptyContext('idk btw thx')).normalizedQuery).toBe(
      'i do not know by the way thanks',
    );
  });

  it('collapses three or more repeated letters', () => {
    expect(
      new RepeatedCharacterNormalizer().process(emptyContext('heyyyy coool'))
        .normalizedQuery,
    ).toBe('hey col');
  });

  it('tokenizes words, email, numbers, URL, and emoji without punctuation noise', () => {
    const result = new Tokenizer().process(
      emptyContext('mail a@b.com; see https://x.dev 42 😊!'),
    );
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
      new SentenceSplitter().process(emptyContext('one. two? three!')).sentences,
    ).toEqual(['one.', 'two?', 'three!']);
  });

  it('extracts structural metadata and flags only', () => {
    const base = {
      ...emptyContext('Email a@b.com? Visit https://x.dev with 2 😊 `code`'),
      tokens: ['Email', 'a@b.com', '?', 'Visit', 'https://x.dev', 'with', '2', '😊'],
      sentences: ['Email a@b.com?', 'Visit https://x.dev with 2 😊 `code`'],
    };
    const result = new FeatureExtractor().process(base);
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
    expect(new LanguageDetector().process(emptyContext('नमस्ते')).language).toBe('hi');
    expect(new LanguageDetector().process(emptyContext('123 😊')).language).toBe('und');
  });
});

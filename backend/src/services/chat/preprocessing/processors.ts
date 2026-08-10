import { BadRequestException } from '@/exceptions';
import type { ProcessingContext, QueryProcessor } from './types.js';

const withText = (
  context: ProcessingContext,
  transform: (value: string) => string,
): ProcessingContext => ({
  ...context,
  normalizedQuery: transform(context.normalizedQuery),
});

export const validateInput = (context: ProcessingContext): ProcessingContext => {
  if (context.originalQuery.length === 0)
    throw new BadRequestException('Query must not be empty');
  if (context.originalQuery.length > 10_000)
    throw new BadRequestException('Query must not exceed 10000 characters');

  return { ...context };
};

export const normalizeUnicode = (context: ProcessingContext): ProcessingContext =>
  withText(context, (value) => value.normalize('NFKC'));

export const normalizeWhitespace = (context: ProcessingContext): ProcessingContext =>
  withText(context, (value) => value.replace(/\s+/gu, ' ').trim());

const CHARACTER_REPLACEMENTS: Readonly<Record<string, string>> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201A': "'",
  '\u201B': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u201F': '"',
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '-',
  '\u2013': '-',
  '\u2014': '-',
  '\u2015': '-',
  '\u2026': '...',
};

export const normalizeCharacters = (context: ProcessingContext): ProcessingContext =>
  withText(context, (value) =>
    value
      .replace(/[\u200B-\u200D\u2060\uFEFF]/gu, '')
      .replace(
        /[\u2010-\u2015\u2018-\u201F\u2026]/gu,
        (character) => CHARACTER_REPLACEMENTS[character] ?? character,
      ),
  );

export const normalizeLowercase = (context: ProcessingContext): ProcessingContext =>
  withText(context, (value) => value.toLocaleLowerCase('en-US'));

const CONTRACTIONS: Readonly<Record<string, string>> = {
  "aren't": 'are not',
  "can't": 'cannot',
  "couldn't": 'could not',
  "didn't": 'did not',
  "doesn't": 'does not',
  "don't": 'do not',
  "hadn't": 'had not',
  "hasn't": 'has not',
  "haven't": 'have not',
  "he's": 'he is',
  "i'd": 'i would',
  "i'll": 'i will',
  "i'm": 'i am',
  "i've": 'i have',
  "isn't": 'is not',
  "it's": 'it is',
  "let's": 'let us',
  "shouldn't": 'should not',
  "that's": 'that is',
  "they're": 'they are',
  "wasn't": 'was not',
  "we're": 'we are',
  "weren't": 'were not',
  "won't": 'will not',
  "wouldn't": 'would not',
  "you're": 'you are',
};

export const expandContractions = (context: ProcessingContext): ProcessingContext =>
  withText(context, (value) =>
    value.replace(
      /\b[\p{L}]+['’][\p{L}]+\b/gu,
      (match) => CONTRACTIONS[match.replace('’', "'")] ?? match,
    ),
  );

const SLANG: Readonly<Record<string, string>> = {
  afaik: 'as far as i know',
  btw: 'by the way',
  idk: 'i do not know',
  imo: 'in my opinion',
  imho: 'in my humble opinion',
  lol: 'laughing out loud',
  pls: 'please',
  thx: 'thanks',
  u: 'you',
  ur: 'your',
};

export const expandSlang = (context: ProcessingContext): ProcessingContext =>
  withText(context, (value) =>
    value.replace(/\b[\p{L}\p{N}_]+\b/gu, (match) => SLANG[match] ?? match),
  );

export const normalizeRepeatedCharacters = (
  context: ProcessingContext,
): ProcessingContext =>
  withText(context, (value) => value.replace(/(\p{L})\1{2,}/giu, '$1'));

export const normalizeRepeatedPunctuation = (
  context: ProcessingContext,
): ProcessingContext =>
  withText(context, (value) =>
    value
      .replace(/([!?.,;:])\1+/gu, '$1')
      .replace(/(\p{Extended_Pictographic})(?:\uFE0F)?(?:\s*\1(?:\uFE0F)?)*/gu, '$1'),
  );

const TOKEN_PATTERN =
  /https?:\/\/[^\s]+|www\.[^\s]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}|\p{L}+(?:['’]\p{L}+)*|\p{N}+(?:[.,]\p{N}+)*|[\p{Extended_Pictographic}\uFE0F\u200D]+|[^\s]/gu;

export const tokenize = (context: ProcessingContext): ProcessingContext => {
  const tokens = (context.normalizedQuery.match(TOKEN_PATTERN) ?? []).map((token) =>
    /^(?:https?:\/\/|www\.)/u.test(token) ? token.replace(/[!?.,;:]+$/u, '') : token,
  );
  const lexicalTokens = tokens.filter(
    (token) => !/^\p{P}+$/u.test(token) && token.trim().length > 0,
  );
  const semanticTokens = lexicalTokens.filter(
    (token) =>
      !/^(?:https?:\/\/|www\.)/u.test(token) &&
      !/^[\p{L}\p{N}._%+-]+@/u.test(token) &&
      !/^\p{Extended_Pictographic}/u.test(token),
  );

  return {
    ...context,
    tokens: lexicalTokens,
    semanticTokens,
  };
};

export const splitSentences = (context: ProcessingContext): ProcessingContext => {
  const sentences =
    context.normalizedQuery
      .match(/.+?(?:[.!?]+(?=\s|$)|$)/gu)
      ?.map((value) => value.trim())
      .filter(Boolean) ?? [];

  return { ...context, sentences };
};

export const extractFeatures = (context: ProcessingContext): ProcessingContext => {
  const query = context.normalizedQuery;
  const urls = query.match(/(?:https?:\/\/|www\.)[^\s]+/gu) ?? [];
  const emails = query.match(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu) ?? [];
  const emojis = query.match(/\p{Extended_Pictographic}/gu) ?? [];
  const numbers = query.match(/\p{N}+(?:[.,]\p{N}+)*/gu) ?? [];
  const words = query.match(/\p{L}+(?:['’]\p{L}+)*/gu) ?? [];
  const punctuation = query.match(/\p{P}/gu) ?? [];

  return {
    ...context,
    metadata: {
      characterCount: [...query].length,
      wordCount: words.length,
      tokenCount: context.tokens.length,
      semanticTokenCount: context.semanticTokens.length,
      sentenceCount: context.sentences.length,
      urlCount: urls.length,
      emailCount: emails.length,
      emojiCount: emojis.length,
      numberCount: numbers.length,
      punctuationCount: punctuation.length,
    },
    flags: {
      isQuestion: /\?(?:\s|$)/u.test(query),
      hasUrls: urls.length > 0,
      hasEmails: emails.length > 0,
      hasEmojis: emojis.length > 0,
      hasNumbers: numbers.length > 0,
      hasCode:
        /```|`[^`]+`|<\/?[a-z][^>]*>|\b(?:const|let|var|function|class)\s/iu.test(
          query,
        ),
      hasPunctuation: punctuation.length > 0,
      hasNonAscii: [...context.originalQuery].some(
        (character) => (character.codePointAt(0) ?? 0) > 127,
      ),
    },
  };
};

const SCRIPT_LANGUAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\p{Script=Devanagari}/u, 'hi'],
  [/\p{Script=Cyrillic}/u, 'ru'],
  [/\p{Script=Arabic}/u, 'ar'],
  [/\p{Script=Han}/u, 'zh'],
  [/\p{Script=Hiragana}|\p{Script=Katakana}/u, 'ja'],
  [/\p{Script=Hangul}/u, 'ko'],
  [/\p{Script=Latin}/u, 'en'],
];

export const detectLanguage = (context: ProcessingContext): ProcessingContext => ({
  ...context,
  language:
    SCRIPT_LANGUAGES.find(([pattern]) => pattern.test(context.normalizedQuery))?.[1] ??
    'und',
});

export const defaultProcessors = (): QueryProcessor[] => [
  { name: 'input-validation', process: validateInput },
  { name: 'unicode-normalizer', process: normalizeUnicode },
  { name: 'whitespace-normalizer', process: normalizeWhitespace },
  { name: 'character-normalizer', process: normalizeCharacters },
  { name: 'lowercase-normalizer', process: normalizeLowercase },
  { name: 'contraction-expander', process: expandContractions },
  { name: 'slang-expander', process: expandSlang },
  { name: 'repeated-character-normalizer', process: normalizeRepeatedCharacters },
  { name: 'repeated-punctuation-normalizer', process: normalizeRepeatedPunctuation },
  { name: 'tokenizer', process: tokenize },
  { name: 'sentence-splitter', process: splitSentences },
  { name: 'feature-extractor', process: extractFeatures },
  { name: 'language-detector', process: detectLanguage },
];

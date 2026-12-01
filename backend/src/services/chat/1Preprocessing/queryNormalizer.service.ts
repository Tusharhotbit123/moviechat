const CHARACTER_REPLACEMENTS: Readonly<Record<string, string>> = {
  '\u2018': '\'',
  '\u2019': '\'',
  '\u201A': '\'',
  '\u201B': '\'',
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

const CONTRACTIONS: Readonly<Record<string, string>> = {
  'aren\'t': 'are not',
  'can\'t': 'cannot',
  'couldn\'t': 'could not',
  'didn\'t': 'did not',
  'doesn\'t': 'does not',
  'don\'t': 'do not',
  'hadn\'t': 'had not',
  'hasn\'t': 'has not',
  'haven\'t': 'have not',
  'he\'s': 'he is',
  'i\'d': 'i would',
  'i\'ll': 'i will',
  'i\'m': 'i am',
  'i\'ve': 'i have',
  'isn\'t': 'is not',
  'it\'s': 'it is',
  'let\'s': 'let us',
  'shouldn\'t': 'should not',
  'that\'s': 'that is',
  'they\'re': 'they are',
  'wasn\'t': 'was not',
  'we\'re': 'we are',
  'weren\'t': 'were not',
  'won\'t': 'will not',
  'wouldn\'t': 'would not',
  'you\'re': 'you are',
};

/** Cleans a question into the text retrieval searches with; the model still sees the original question. */
export class QueryNormalizer {

  static normalize(query: string): string {

    return query
      .normalize('NFKC')
      .replace(/\s+/gu, ' ')
      .trim()
      .replace(/[\u200B-\u200D\u2060\uFEFF]/gu, '')
      .replace(/[\u2010-\u2015\u2018-\u201F\u2026]/gu, (character) => CHARACTER_REPLACEMENTS[character] ?? character)
      .toLocaleLowerCase('en-US')
      .replace(/\b[\p{L}]+['’][\p{L}]+\b/gu, (match) => CONTRACTIONS[match.replace('’', '\'')] ?? match)
      .replace(/(\p{L})\1{2,}/giu, '$1')
      .replace(/([!?.,;:])\1+/gu, '$1')
      .replace(/(\p{Extended_Pictographic})(?:\uFE0F)?(?:\s*\1(?:\uFE0F)?)*/gu, '$1');

  }

}

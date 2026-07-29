import type { MovieEntityType } from '@/interfaces/query-understanding';

export interface EntityAliasEntry {
  canonical: string;
  type: MovieEntityType;
  aliases: string[];
}

export interface AliasMatch {
  rawText: string;
  normalizedText: string;
  canonical: string;
  type: MovieEntityType;
  confidence: number;
  matchedAlias: string;
  matchingRule: 'EXACT' | 'ALIAS' | 'FUZZY';
}

const entries: EntityAliasEntry[] = [
  {
    canonical: 'Harry Potter',
    type: 'FRANCHISE',
    aliases: [
      'Harry Potter', 'Harry Potter movies', 'Harry Potter films',
      'Harry Potter franchise', 'HP movies', 'HP films', 'Wizarding World',
      'Harry Poter',
    ],
  },
  {
    canonical: 'X-Men',
    type: 'FRANCHISE',
    aliases: ['X-Men', 'X Men', 'Xmen', 'The X-Men movies', 'X-Men films'],
  },
  {
    canonical: 'The Lord of the Rings',
    type: 'FRANCHISE',
    aliases: [
      'Lord of the Rings', 'The Lord of the Rings', 'LOTR',
      'Lord Of Rings', 'The Rings Trilogy', 'LOTR movies',
    ],
  },
  {
    canonical: 'Marvel Cinematic Universe',
    type: 'FRANCHISE',
    aliases: ['MCU', 'Marvel movies', 'Marvel films', 'Marvel Cinematic Universe'],
  },
  {
    canonical: 'Mission: Impossible',
    type: 'FRANCHISE',
    aliases: ['MI movies', 'Mission Impossible movies', 'Mission Impossible franchise'],
  },
  {
    canonical: 'The Dark Knight Trilogy',
    type: 'FRANCHISE',
    aliases: ['Batman trilogy', 'Dark Knight trilogy', 'Nolan Batman movies'],
  },
  {
    canonical: 'Interstellar',
    type: 'MOVIE',
    aliases: ['Interstellar', 'Intersteller', 'Interstelar'],
  },
  {
    canonical: 'The Dark Knight',
    type: 'MOVIE',
    aliases: ['The Dark Knight', 'TDK'],
  },
  {
    canonical: 'Mission: Impossible – Fallout',
    type: 'MOVIE',
    aliases: [
      'Mission Impossible Fallout',
      'Mission: Impossible Fallout',
      'MI Fallout',
    ],
  },
  {
    canonical: 'Spider-Man 2',
    type: 'MOVIE',
    aliases: ['Spider-Man II', 'Spider Man 2', 'Spiderman 2'],
  },
  {
    canonical: 'Avengers: Endgame',
    type: 'MOVIE',
    aliases: ['Endgame', 'Avengers Endgame'],
  },
  {
    canonical: 'Pixar Animation Studios',
    type: 'STUDIO',
    aliases: ['Pixar', 'Pixar Studios'],
  },
  {
    canonical: 'Warner Bros.',
    type: 'STUDIO',
    aliases: ['Warner Bros', 'Warner Brothers', 'WB'],
  },
  {
    canonical: 'Christopher Nolan',
    type: 'DIRECTOR',
    aliases: ['Nolan', 'Chris Nolan', 'Christopher Nolan'],
  },
  {
    canonical: 'Steven Spielberg',
    type: 'DIRECTOR',
    aliases: ['Spielberg', 'Steven Spielberg'],
  },
  {
    canonical: 'Leonardo DiCaprio',
    type: 'ACTOR',
    aliases: ['Leo DiCaprio', 'DiCaprio', 'Leonardo Dicaprio'],
  },
  {
    canonical: 'Robert Downey Jr.',
    type: 'ACTOR',
    aliases: ['RDJ', 'Robert Downey Junior', 'Robert Downey Jr'],
  },
];

const typoWords: Record<string, string> = {
  relase: 'release',
  realease: 'release',
  runtme: 'runtime',
  budjet: 'budget',
  awrds: 'awards',
  sequal: 'sequel',
  prequal: 'prequel',
  directer: 'director',
};

export const normalizeEntityText = (value: string): string =>
  value.normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/\b(?:movies?|films?|series|franchise)\b/g, ' ')
    .replace(/\b(?:ii)\b/g, '2')
    .replace(/\b(?:iii)\b/g, '3')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');

const distance = (left: string, right: string): number => {
  const rows = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = rows[0] ?? 0;
    rows[0] = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const previous = rows[rightIndex] ?? 0;
      rows[rightIndex] = Math.min(
        (rows[rightIndex] ?? 0) + 1,
        (rows[rightIndex - 1] ?? 0) + 1,
        diagonal + Number(left[leftIndex - 1] !== right[rightIndex - 1]),
      );
      diagonal = previous;
    }
  }

  return rows[right.length] ?? Math.max(left.length, right.length);
};

const similarity = (left: string, right: string): number =>
  1 - distance(left, right) / Math.max(1, left.length, right.length);

export class EntityAliasDictionary {
  static normalizeQuery(query: string): string {
    return query.split(/\b/).map((token) =>
      typoWords[token.toLocaleLowerCase()] ?? token).join('');
  }

  static match(value: string): AliasMatch | null {
    const normalized = normalizeEntityText(value);
    let best: AliasMatch | null = null;
    for (const entry of entries)
      for (const alias of entry.aliases) {
        const normalizedAlias = normalizeEntityText(alias);
        const exact = normalized === normalizeEntityText(entry.canonical);
        const aliasMatch = normalized === normalizedAlias;
        const fuzzyScore = similarity(normalized, normalizedAlias);
        const matchingRule = exact ? 'EXACT'
          : aliasMatch ? 'ALIAS'
            : fuzzyScore >= (normalized.length < 6 ? 0.86 : 0.8) ? 'FUZZY' : null;
        if (!matchingRule) continue;
        const confidence = matchingRule === 'EXACT' ? 1
          : matchingRule === 'ALIAS' ? 0.99 : Math.min(0.94, fuzzyScore);
        if (!best || confidence > best.confidence)
          best = {
            rawText: value,
            normalizedText: normalized,
            canonical: entry.canonical,
            type: entry.type,
            confidence,
            matchedAlias: alias,
            matchingRule,
          };
      }

    return best;
  }

  static findInQuery(query: string): AliasMatch[] {
    const normalizedQuery = normalizeEntityText(query);
    const matches: AliasMatch[] = [];
    for (const entry of entries) {
      let matched = false;
      for (const alias of entry.aliases) {
        const normalizedAlias = normalizeEntityText(alias);
        if (!normalizedAlias || !new RegExp(
          `(?:^|\\s)${normalizedAlias.replace(/\s+/g, '\\s+')}(?:$|\\s)`,
          'i',
        ).test(normalizedQuery)) continue;
        matches.push({
          rawText: alias,
          normalizedText: normalizedAlias,
          canonical: entry.canonical,
          type: entry.type,
          confidence: normalizedAlias === normalizeEntityText(entry.canonical) ? 1 : 0.99,
          matchedAlias: alias,
          matchingRule: normalizedAlias === normalizeEntityText(entry.canonical)
            ? 'EXACT' : 'ALIAS',
        });
        matched = true;
        break;
      }
      if (matched) continue;
      const queryWords = normalizedQuery.split(' ');
      let bestFuzzy: AliasMatch | null = null;
      for (const alias of entry.aliases) {
        const normalizedAlias = normalizeEntityText(alias);
        const wordCount = normalizedAlias.split(' ').length;
        for (let index = 0; index <= queryWords.length - wordCount; index += 1) {
          const rawText = queryWords.slice(index, index + wordCount).join(' ');
          const fuzzyScore = similarity(rawText, normalizedAlias);
          if (fuzzyScore < (normalizedAlias.length < 6 ? 0.9 : 0.82)) continue;
          if (!bestFuzzy || fuzzyScore > bestFuzzy.confidence)
            bestFuzzy = {
              rawText,
              normalizedText: rawText,
              canonical: entry.canonical,
              type: entry.type,
              confidence: Math.min(0.94, fuzzyScore),
              matchedAlias: alias,
              matchingRule: 'FUZZY',
            };
        }
      }
      if (bestFuzzy) matches.push(bestFuzzy);
    }

    return matches;
  }
}

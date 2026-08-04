import type { Intent } from '@/interfaces/query-understanding';

export interface NlpQueryAnalysis {
  candidateIntent: Intent | null;
  confidence: number;
  aggregate: boolean;
  entities: string[];
  constraints: Record<string, string | number | boolean | string[]>;
  conversationReferences: string[];
  tokens: string[];
  posTags: Array<{
    token: string;
    tag: 'VERB' | 'PRONOUN' | 'NUMBER' | 'PROPER_NOUN' | 'NOUN';
  }>;
  dependencyHints: Array<{ relation: string; value: string }>;
  namedEntities: Array<{ value: string; type: 'MOVIE_OR_PERSON' }>;
  ambiguous: boolean;
}

const genreAliases: Record<string, string> = {
  action: 'Action',
  comedy: 'Comedy',
  documentary: 'Documentary',
  drama: 'Drama',
  fantasy: 'Fantasy',
  horror: 'Horror',
  mystery: 'Mystery',
  romance: 'Romance',
  romcom: 'Romance',
  'rom-com': 'Romance',
  'sci-fi': 'Science Fiction',
  'science fiction': 'Science Fiction',
  thriller: 'Thriller',
  western: 'Western',
};

const extractConstraints = (query: string): NlpQueryAnalysis['constraints'] => {
  const constraints: NlpQueryAnalysis['constraints'] = {};
  const genres = Object.entries(genreAliases)
    .filter(([alias]) =>
      new RegExp(`\\b${alias.replace('-', '[- ]?')}\\b`, 'i').test(query),
    )
    .map(([, genre]) => genre);
  if (genres.length) constraints.genre = [...new Set(genres)];
  const count = query.match(
    /\b(?:top|best|recommend|suggest)\s+(?:me\s+)?(\d{1,2})\b|\b(\d{1,2})\s+(?:movies?|films?)\b/i,
  );
  const countValue = count?.[1] ?? count?.[2];
  if (countValue) constraints.count = Math.min(Number(countValue), 50);
  const year = query.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (year) constraints.year = Number(year);
  const decade = query.match(/\b((?:19|20)\d0)s\b/i)?.[1];
  if (decade) constraints.decade = Number(decade);
  const runtime = query.match(
    /\b(?:under|less\s+than)\s+(\d+)\s*(?:hours?|hrs?|minutes?|mins?)\b/i,
  );
  if (runtime) {
    const amount = Number(runtime[1]);
    constraints.runtime = /hour|hr/i.test(runtime[0]) ? amount * 60 : amount;
  }
  const language = query.match(
    /\b(?:in|language)\s+(English|Hindi|Spanish|French|German|Japanese|Korean|Tamil|Telugu)\b/i,
  )?.[1];
  if (language) constraints.language = language;
  const director =
    query.match(
      /\b(?:by|directed\s+by)\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*){0,3})/,
    )?.[1] ??
    (/\bNolan\b/.test(query) ? 'Christopher Nolan' : undefined) ??
    query.match(
      /\b(?:Best|Top)\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*){0,3})\s+movies?\b/,
    )?.[1];
  if (director) constraints.director = director;
  const actor = query.match(
    /\b(?:starring|with)\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*){0,3})/,
  )?.[1];
  if (actor) constraints.actor = actor;
  const moods = [
    ...query.matchAll(
      /\b(feel-good|happy|sad|emotional|dark|funny|romantic|family[- ]friendly|underrated|recent)\b/gi,
    ),
  ]
    .map((match) => match[1]?.toLowerCase())
    .filter((value): value is string => Boolean(value));
  if (moods.length) constraints.mood = [...new Set(moods)];

  return constraints;
};

const extractReferences = (query: string): string[] =>
  [
    ...query.matchAll(
      /\b(it|that|this\s+movie|first\s+one|second\s+one|the\s+other\s+one)\b/gi,
    ),
  ].map((match) => match[0].toLowerCase());

const extractNamedEntities = (query: string): string[] => {
  const similaritySeed = query
    .match(/\b(?:like|similar\s+to)\s+([^?.!,]+)$/i)?.[1]
    ?.trim();
  const values = [...query.matchAll(/\b[A-Z][\w'’:-]*(?:\s+[A-Z][\w'’:-]*){0,6}\b/g)]
    .map((match) =>
      match[0]
        .replace(
          /^(?:Suggest|Recommend|Best|Top|Compare|Explain|Why|How|Summarize|Analyze|Interpret|Describe|Tell|Give|Provide|Break\s+Down)\s+/i,
          '',
        )
        .trim(),
    )
    .filter(
      (value) =>
        !/^(?:I|It|They|Them|This|That|These|Those|The|A|An|And|Also|But|Then|Who|What|How|List|Show|Find|Suggest|Recommend|Best|Top|Compare|Explain|Why|Summarize|Analyze|Interpret|Describe|Tell|Give|Provide|Movies?|Films?)$/i.test(
          value,
        ),
    );

  return [...new Set([...(similaritySeed ? [similaritySeed] : []), ...values])];
};

export class NlpQueryAnalyzer {
  static analyze(query: string): NlpQueryAnalysis {
    const normalized = query.trim();
    const tokens = normalized.match(/[\p{L}\p{N}'’-]+/gu) ?? [];
    const conversationReferences = extractReferences(normalized);
    const constraints = extractConstraints(normalized);
    const entities = extractNamedEntities(normalized).filter(
      (entity) =>
        entity.toLocaleLowerCase() !==
          String(constraints.director ?? '').toLocaleLowerCase() &&
        entity.toLocaleLowerCase() !==
          String(constraints.actor ?? '').toLocaleLowerCase() &&
        !Object.keys(genreAliases).some((genre) => entity.toLocaleLowerCase() === genre),
    );
    const verbs =
      /^(?:recommend|suggest|compare|explain|watch|find|show|list|describe)$/i;
    const pronouns = /^(?:it|that|this|one|i|we|you)$/i;
    const posTags = tokens.map((token) => ({
      token,
      tag: verbs.test(token)
        ? ('VERB' as const)
        : pronouns.test(token)
          ? ('PRONOUN' as const)
          : /^\d+$/.test(token)
            ? ('NUMBER' as const)
            : /^[A-Z]/.test(token)
              ? ('PROPER_NOUN' as const)
              : ('NOUN' as const),
    }));

    return {
      candidateIntent: null,
      confidence: entities.length || Object.keys(constraints).length ? 0.9 : 0.82,
      aggregate: /\b(?:how\s+many|count|average|total)\b/i.test(normalized),
      entities,
      constraints,
      conversationReferences,
      tokens,
      posTags,
      dependencyHints: [
        ...entities.map((value) => ({ relation: 'entity', value })),
        ...Object.entries(constraints).map(([relation, value]) => ({
          relation,
          value: Array.isArray(value) ? value.join(', ') : String(value),
        })),
      ],
      namedEntities: entities.map((value) => ({ value, type: 'MOVIE_OR_PERSON' })),
      ambiguous: conversationReferences.length > 0,
    };
  }
}

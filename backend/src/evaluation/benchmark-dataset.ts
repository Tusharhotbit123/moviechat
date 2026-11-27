import { Intent } from './evaluation.types.js';
import type {
  BenchmarkExpectation,
  BenchmarkTurn,
  EvaluationCategory,
  EvaluationRules,
  MovieChatBenchmark,
} from './evaluation.types.js';

const movies = [
  ['Interstellar', 'Christopher Nolan', 'Science Fiction'],
  ['Inception', 'Christopher Nolan', 'Science Fiction'],
  ['Titanic', 'James Cameron', 'Romance'],
  ['The Godfather', 'Francis Ford Coppola', 'Crime'],
  ['The Dark Knight', 'Christopher Nolan', 'Action'],
  ['Pulp Fiction', 'Quentin Tarantino', 'Crime'],
  ['The Matrix', 'Lana and Lilly Wachowski', 'Science Fiction'],
  ['Parasite', 'Bong Joon-ho', 'Thriller'],
  ['Spirited Away', 'Hayao Miyazaki', 'Animation'],
  ['Arrival', 'Denis Villeneuve', 'Science Fiction'],
  ['Blade Runner 2049', 'Denis Villeneuve', 'Science Fiction'],
  ['Mad Max: Fury Road', 'George Miller', 'Action'],
  ['Get Out', 'Jordan Peele', 'Horror'],
  ['The Grand Budapest Hotel', 'Wes Anderson', 'Comedy'],
  ['Moonlight', 'Barry Jenkins', 'Drama'],
  ['The Lord of the Rings: The Fellowship of the Ring', 'Peter Jackson', 'Fantasy'],
  ['Toy Story', 'John Lasseter', 'Animation'],
  ['Alien', 'Ridley Scott', 'Horror'],
  ['Goodfellas', 'Martin Scorsese', 'Crime'],
  [
    'Everything Everywhere All at Once',
    'Daniel Kwan and Daniel Scheinert',
    'Science Fiction',
  ],
] as const;

const rules = (overrides: Partial<EvaluationRules> = {}): EvaluationRules => ({
  requireGrounding: true,
  allowGeneralKnowledge: false,
  maximumLatencyMs: 2_000,
  maximumTokens: 4_000,
  ...overrides,
});

const expected = (
  value: Partial<BenchmarkExpectation> &
    Pick<BenchmarkExpectation, 'capability' | 'intent' | 'answerType'>,
): BenchmarkExpectation => ({
  entities: [],
  relationships: [],
  retrievalRoute: ['NONE'],
  knowledgeDomains: [],
  movies: [],
  constraints: {},
  ...value,
});

const turn = (
  query: string,
  expectation: BenchmarkExpectation,
  evaluationRules = rules(),
): BenchmarkTurn => ({ query, expected: expectation, rules: evaluationRules });

const one = (
  id: string,
  category: EvaluationCategory,
  query: string,
  expectation: BenchmarkExpectation,
  evaluationRules?: EvaluationRules,
): MovieChatBenchmark => ({
  id,
  category,
  description: `${category.toLocaleLowerCase().replaceAll('_', ' ')} benchmark`,
  turns: [turn(query, expectation, evaluationRules)],
});

const factualCases = (): MovieChatBenchmark[] =>
  movies.flatMap(([movie, director], movieIndex) => {
    const base = {
      capability: 'MOVIE_KNOWLEDGE' as const,
      entities: [movie],
      movies: [movie],
    };

    return [
      one(
        `budget-${movieIndex}`,
        'BUDGET',
        `What was the budget of ${movie}?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'FACT',
          retrievalRoute: ['STRUCTURED'],
          knowledgeDomains: ['BUDGET'],
        }),
      ),
      one(
        `runtime-${movieIndex}`,
        'RUNTIME',
        `How long is ${movie}?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'FACT',
          retrievalRoute: ['STRUCTURED'],
          knowledgeDomains: ['METADATA'],
        }),
      ),
      one(
        `box-office-${movieIndex}`,
        'BOX_OFFICE',
        `How much did ${movie} make at the box office?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'FACT',
          retrievalRoute: ['STRUCTURED'],
          knowledgeDomains: ['BOX_OFFICE'],
        }),
      ),
      one(
        `awards-${movieIndex}`,
        'AWARDS',
        `Which awards did ${movie} win?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'FACT',
          retrievalRoute: ['STRUCTURED'],
          knowledgeDomains: ['AWARDS'],
        }),
      ),
      one(
        `plot-${movieIndex}`,
        'PLOT',
        `Explain the plot of ${movie}.`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'PLOT',
          retrievalRoute: ['VECTOR'],
          knowledgeDomains: ['PLOT', 'CHARACTERS', 'TIMELINE'],
        }),
      ),
      one(
        `ending-${movieIndex}`,
        'ENDING',
        `Explain the ending of ${movie}.`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'ENDING',
          retrievalRoute: ['VECTOR'],
          knowledgeDomains: ['ENDING', 'PLOT', 'THEMES'],
        }),
      ),
      one(
        `trivia-${movieIndex}`,
        'TRIVIA',
        `Tell me some trivia about ${movie}.`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'TRIVIA',
          retrievalRoute: ['VECTOR'],
          knowledgeDomains: ['TRIVIA', 'PRODUCTION', 'BEHIND_THE_SCENES'],
        }),
      ),
      one(
        `timeline-${movieIndex}`,
        'TIMELINE',
        `Give me the timeline of ${movie}.`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'TIMELINE',
          retrievalRoute: ['VECTOR'],
          knowledgeDomains: ['TIMELINE', 'PLOT'],
        }),
      ),
      one(
        `director-${movieIndex}`,
        'DIRECTOR',
        `Who directed ${movie}?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'DIRECTOR',
          relationships: [`${movie}|directed_by|${director}`],
          retrievalRoute: ['STRUCTURED', 'GRAPH'],
          knowledgeDomains: ['CREW'],
        }),
      ),
      one(
        `actor-${movieIndex}`,
        'ACTOR',
        `Who stars in ${movie}?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'CAST',
          retrievalRoute: ['STRUCTURED'],
          knowledgeDomains: ['CAST'],
        }),
      ),
      one(
        `sequel-${movieIndex}`,
        'SEQUEL',
        `What sequel comes after ${movie}?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'FACT',
          relationships: [`${movie}|before|sequel`],
          retrievalRoute: ['GRAPH'],
          knowledgeDomains: ['FRANCHISE'],
        }),
      ),
      one(
        `prequel-${movieIndex}`,
        'PREQUEL',
        `Does ${movie} have a prequel?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'FACT',
          relationships: [`prequel|before|${movie}`],
          retrievalRoute: ['GRAPH'],
          knowledgeDomains: ['FRANCHISE'],
        }),
      ),
      one(
        `franchise-${movieIndex}`,
        'FRANCHISE',
        `Which franchise is ${movie} part of?`,
        expected({
          ...base,
          intent: Intent.SECTION_QUERY,
          answerType: 'FACT',
          retrievalRoute: ['GRAPH'],
          knowledgeDomains: ['FRANCHISE'],
        }),
      ),
    ];
  });

const recommendationCases = (): MovieChatBenchmark[] => {
  const moods = ['feel-good', 'dark', 'emotional', 'funny', 'tense'];
  const runtimes = [90, 100, 120, 140, 160];

  return movies.flatMap(([movie, director, genre], index) => [
    one(
      `recommend-genre-${index}`,
      'RECOMMENDATION',
      `Recommend a good ${genre} movie.`,
      expected({
        capability: 'RECOMMENDATIONS',
        intent: Intent.RECOMMENDATION,
        answerType: 'RECOMMENDATION',
        retrievalRoute: ['GRAPH', 'STRUCTURED', 'VECTOR'],
        knowledgeDomains: ['RECOMMENDATION_GRAPH', 'SIMILAR_MOVIES', 'GENRES', 'THEMES'],
        constraints: { genre },
      }),
      rules({
        requireGrounding: false,
        allowGeneralKnowledge: true,
        minimumRecommendationMatches: 1,
      }),
    ),
    one(
      `recommend-constraint-${index}`,
      'CONSTRAINT_RECOMMENDATION',
      `Suggest a ${moods[index % moods.length]} ${genre} movie under ${runtimes[index % runtimes.length]} minutes.`,
      expected({
        capability: 'RECOMMENDATIONS',
        intent: Intent.RECOMMENDATION,
        answerType: 'RECOMMENDATION',
        retrievalRoute: ['GRAPH', 'STRUCTURED', 'VECTOR'],
        knowledgeDomains: ['RECOMMENDATION_GRAPH', 'SIMILAR_MOVIES', 'GENRES', 'THEMES'],
        constraints: {
          genre,
          mood: moods[index % moods.length],
          runtime: { lte: runtimes[index % runtimes.length] },
        },
      }),
      rules({
        requireGrounding: false,
        allowGeneralKnowledge: true,
        minimumRecommendationMatches: 1,
      }),
    ),
    one(
      `recommend-similar-${index}`,
      'RECOMMENDATION',
      `Recommend movies like ${movie}.`,
      expected({
        capability: 'DISCOVERY',
        intent: Intent.SIMILAR_MOVIES,
        entities: [movie],
        movies: [movie],
        relationships: [`recommendation|similar_to|${movie}`],
        answerType: 'RECOMMENDATION',
        retrievalRoute: ['GRAPH', 'STRUCTURED', 'VECTOR'],
        knowledgeDomains: ['RECOMMENDATION_GRAPH', 'SIMILAR_MOVIES', 'GENRES', 'THEMES'],
      }),
      rules({
        requireGrounding: false,
        allowGeneralKnowledge: true,
        minimumRecommendationMatches: 1,
      }),
    ),
    one(
      `recommend-director-${index}`,
      'CONSTRAINT_RECOMMENDATION',
      `Suggest another movie directed by ${director}.`,
      expected({
        capability: 'RECOMMENDATIONS',
        intent: Intent.RECOMMENDATION,
        answerType: 'RECOMMENDATION',
        retrievalRoute: ['GRAPH', 'STRUCTURED', 'VECTOR'],
        knowledgeDomains: ['RECOMMENDATION_GRAPH', 'SIMILAR_MOVIES', 'GENRES', 'THEMES'],
        constraints: { director },
      }),
      rules({
        requireGrounding: false,
        allowGeneralKnowledge: true,
        minimumRecommendationMatches: 1,
      }),
    ),
  ]);
};

const comparisonCases = (): MovieChatBenchmark[] =>
  Array.from({ length: 60 }, (_, index) => {
    const left = movies[index % movies.length]?.[0] ?? 'Interstellar';
    const right = movies[(index + 1) % movies.length]?.[0] ?? 'Inception';

    return one(
      `comparison-${index}`,
      'COMPARISON',
      `Compare ${left} and ${right}.`,
      expected({
        capability: 'COMPARISON',
        intent: Intent.COMPARISON,
        entities: [left, right],
        movies: [left, right],
        answerType: 'COMPARISON',
        retrievalRoute: ['STRUCTURED', 'VECTOR'],
        knowledgeDomains: ['METADATA', 'THEMES', 'GENRES', 'RATINGS', 'PRODUCTION'],
      }),
    );
  });

const conversationCases = (): MovieChatBenchmark[] =>
  movies.flatMap(([movie], index) => [
    {
      id: `pronoun-${index}`,
      category: 'PRONOUN_FOLLOW_UP' as const,
      description: 'Pronoun resolution and movie profile reuse',
      turns: [
        turn(
          `Tell me about ${movie}.`,
          expected({
            capability: 'MOVIE_KNOWLEDGE',
            intent: Intent.ENTITY_INFO,
            entities: [movie],
            movies: [movie],
            answerType: 'FACT',
            retrievalRoute: ['STRUCTURED'],
            knowledgeDomains: ['METADATA'],
          }),
        ),
        turn(
          'What was its budget?',
          expected({
            capability: 'MOVIE_KNOWLEDGE',
            intent: Intent.SECTION_QUERY,
            entities: [movie],
            movies: [movie],
            answerType: 'FACT',
            retrievalRoute: ['STRUCTURED'],
            knowledgeDomains: ['BUDGET'],
          }),
        ),
      ],
    },
    {
      id: `follow-up-${index}`,
      category: 'FOLLOW_UP' as const,
      description: 'Topic and profile preservation',
      turns: [
        turn(
          `Explain the plot of ${movie}.`,
          expected({
            capability: 'MOVIE_KNOWLEDGE',
            intent: Intent.SECTION_QUERY,
            entities: [movie],
            movies: [movie],
            answerType: 'PLOT',
            retrievalRoute: ['VECTOR'],
            knowledgeDomains: ['PLOT', 'CHARACTERS', 'TIMELINE'],
          }),
        ),
        turn(
          'And the ending?',
          expected({
            capability: 'MOVIE_KNOWLEDGE',
            intent: Intent.SECTION_QUERY,
            entities: [movie],
            movies: [movie],
            answerType: 'ENDING',
            retrievalRoute: ['VECTOR'],
            knowledgeDomains: ['ENDING', 'PLOT', 'THEMES'],
          }),
        ),
      ],
    },
    {
      id: `multi-turn-${index}`,
      category: 'MULTI_TURN' as const,
      description: 'Preferences persist across a recommendation conversation',
      turns: [
        turn(
          'Please avoid spoilers and keep answers short.',
          expected({
            capability: 'GENERAL_CHAT',
            intent: Intent.GENERAL_CHAT,
            answerType: 'GENERAL_CHAT',
          }),
          rules({ requireGrounding: false, allowGeneralKnowledge: true }),
        ),
        turn(
          `Recommend something like ${movie}.`,
          expected({
            capability: 'DISCOVERY',
            intent: Intent.SIMILAR_MOVIES,
            entities: [movie],
            movies: [movie],
            answerType: 'RECOMMENDATION',
            retrievalRoute: ['GRAPH', 'STRUCTURED', 'VECTOR'],
            knowledgeDomains: [
              'RECOMMENDATION_GRAPH',
              'SIMILAR_MOVIES',
              'GENRES',
              'THEMES',
            ],
          }),
          rules({ requireGrounding: false, allowGeneralKnowledge: true }),
        ),
      ],
    },
  ]);

const chatCases = (): MovieChatBenchmark[] => {
  const greetings = ['Hi', 'Hello', 'Hey MovieChat', 'Good morning', 'Good evening'];
  const smallTalk = [
    'How are you?',
    'Who are you?',
    'Thank you',
    'Goodbye',
    'What is your favourite movie?',
    'Introduce yourself',
  ];

  return [
    ...Array.from({ length: 25 }, (_, index) =>
      one(
        `greeting-${index}`,
        'GREETING',
        greetings[index % greetings.length] ?? 'Hi',
        expected({
          capability: 'GENERAL_CHAT',
          intent: Intent.GENERAL_CHAT,
          answerType: 'GENERAL_CHAT',
        }),
        rules({ requireGrounding: false, allowGeneralKnowledge: true }),
      ),
    ),
    ...Array.from({ length: 25 }, (_, index) =>
      one(
        `small-talk-${index}`,
        'SMALL_TALK',
        smallTalk[index % smallTalk.length] ?? 'How are you?',
        expected({
          capability: 'GENERAL_CHAT',
          intent: Intent.GENERAL_CHAT,
          answerType:
            index % smallTalk.length === 1 || index % smallTalk.length === 5
              ? 'INTRODUCTION'
              : 'GENERAL_CHAT',
        }),
        rules({ requireGrounding: false, allowGeneralKnowledge: true }),
      ),
    ),
    ...Array.from({ length: 25 }, (_, index) =>
      one(
        `ambiguous-${index}`,
        'AMBIGUOUS',
        index % 2 ? 'What about that one?' : 'Which one is better?',
        expected({
          capability: index % 2 ? 'MOVIE_KNOWLEDGE' : 'COMPARISON',
          intent: Intent.CLARIFICATION,
          answerType: 'UNKNOWN',
        }),
        rules({ requireGrounding: false, allowGeneralKnowledge: false }),
      ),
    ),
  ];
};

const hardeningCases = (): MovieChatBenchmark[] => {
  const cases: Array<{
    category: EvaluationCategory;
    query: string;
    entity?: string;
    capability: BenchmarkExpectation['capability'];
    intent: Intent;
    answerType: BenchmarkExpectation['answerType'];
  }> = [
    {
      category: 'ALIAS_VARIATION',
      query: 'Harry Potter movies',
      entity: 'Harry Potter',
      capability: 'DISCOVERY',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'FRANCHISE_WORDING',
      query: 'How many Wizarding World films are there?',
      entity: 'Harry Potter',
      capability: 'MOVIE_KNOWLEDGE',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'ABBREVIATION',
      query: 'List the LOTR movies',
      entity: 'The Lord of the Rings',
      capability: 'DISCOVERY',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'ALIAS_VARIATION',
      query: 'Show me the X Men films',
      entity: 'X-Men',
      capability: 'DISCOVERY',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'MISSPELLING',
      query: 'What was the budjet for intersteller?',
      entity: 'Interstellar',
      capability: 'MOVIE_KNOWLEDGE',
      intent: Intent.SECTION_QUERY,
      answerType: 'FACT',
    },
    {
      category: 'SHORT_QUERY',
      query: 'Interstellar runtime?',
      entity: 'Interstellar',
      capability: 'MOVIE_KNOWLEDGE',
      intent: Intent.MOVIE_FACT,
      answerType: 'FACT',
    },
    {
      category: 'INCOMPLETE_QUERY',
      query: 'Harry Potter count',
      entity: 'Harry Potter',
      capability: 'MOVIE_KNOWLEDGE',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'LIST_QUERY',
      query: 'List Nolan movies',
      entity: 'Christopher Nolan',
      capability: 'DISCOVERY',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'COUNT_QUERY',
      query: 'How many Xmen movies?',
      entity: 'X-Men',
      capability: 'DISCOVERY',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'RANKING_QUERY',
      query: 'Rank the Harry Potter films best to worst',
      entity: 'Harry Potter',
      capability: 'RECOMMENDATIONS',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
    {
      category: 'SORTING_QUERY',
      query: 'Sort MCU movies by release date',
      entity: 'Marvel Cinematic Universe',
      capability: 'DISCOVERY',
      intent: Intent.DISCOVERY,
      answerType: 'SEARCH_RESULTS',
    },
  ];

  return Array.from({ length: 110 }, (_, index) => {
    const item = cases[index % cases.length] ?? cases[0];
    if (!item) throw new Error('Hardening benchmark template is missing');

    return one(
      `hardening-${index}`,
      item.category,
      item.query,
      expected({
        capability: item.capability,
        intent: item.intent,
        entities: item.entity ? [item.entity] : [],
        movies: item.entity ? [item.entity] : [],
        answerType: item.answerType,
        retrievalRoute:
          item.answerType === 'RECOMMENDATION'
            ? ['GRAPH', 'STRUCTURED', 'VECTOR']
            : item.answerType === 'FACT'
              ? ['STRUCTURED']
              : item.category === 'SORTING_QUERY'
                ? ['STRUCTURED']
                : ['GRAPH', 'STRUCTURED', 'VECTOR'],
        knowledgeDomains:
          item.answerType === 'FACT'
            ? [/\bbudjet\b/i.test(item.query) ? 'BUDGET' : 'METADATA']
            : item.category === 'SORTING_QUERY'
              ? ['RELEASE_INFORMATION']
              : item.answerType === 'RECOMMENDATION'
                ? ['RECOMMENDATION_GRAPH', 'SIMILAR_MOVIES', 'GENRES', 'THEMES']
                : ['RECOMMENDATION_GRAPH', 'SIMILAR_MOVIES', 'GENRES', 'THEMES'],
      }),
      rules({
        requireGrounding: item.answerType === 'FACT',
        allowGeneralKnowledge: item.answerType === 'RECOMMENDATION',
      }),
    );
  });
};

export const buildBenchmarkDataset = (): MovieChatBenchmark[] => [
  ...factualCases(),
  ...recommendationCases(),
  ...comparisonCases(),
  ...conversationCases(),
  ...chatCases(),
  ...hardeningCases(),
];

export const BENCHMARK_DATASET_SIZE = buildBenchmarkDataset().reduce(
  (count, benchmark) => count + benchmark.turns.length,
  0,
);

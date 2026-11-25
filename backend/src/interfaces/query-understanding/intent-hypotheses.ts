import { Intent } from './query-understanding.interface.js';

export interface IntentHypothesis {
  readonly intent: Intent;
  readonly hypothesis: string;
}

export const INTENT_HYPOTHESES: readonly IntentHypothesis[] = Object.freeze([
  {
    intent: Intent.GENERAL_CHAT,
    hypothesis:
      'The user is greeting the assistant, saying hello, or asking how the assistant is doing.',
  },
  {
    intent: Intent.MOVIE_FACT,
    hypothesis: 'The user wants factual information about a movie.',
  },
  {
    intent: Intent.ENTITY_INFO,
    hypothesis:
      'The user wants information about a movie, actor, director, character, or franchise.',
  },
  {
    intent: Intent.SECTION_QUERY,
    hypothesis: 'The user is asking about a specific scene or section of a movie.',
  },
  {
    intent: Intent.COMPARISON,
    hypothesis: 'The user wants to compare two or more movies.',
  },
  {
    intent: Intent.RECOMMENDATION,
    hypothesis: 'The user wants movie recommendations.',
  },
  {
    intent: Intent.LIST_RECOMMENDATION,
    hypothesis: 'The user wants a list of movies matching some criteria.',
  },
  {
    intent: Intent.SIMILAR_MOVIES,
    hypothesis: 'The user wants movies similar to another movie.',
  },
  {
    intent: Intent.DISCOVERY,
    hypothesis: 'The user wants to discover new movies.',
  },
  {
    intent: Intent.EXPLANATION,
    hypothesis: 'The user wants an explanation of a movie, ending, or concept.',
  },
  {
    intent: Intent.WHY_QUESTION,
    hypothesis: 'The user is asking why something happened in a movie.',
  },
  {
    intent: Intent.HOW_QUESTION,
    hypothesis: 'The user is asking how something works in a movie.',
  },
  {
    intent: Intent.OPINION,
    hypothesis: 'The user wants an opinion or review.',
  },
  {
    intent: Intent.CLARIFICATION,
    hypothesis: 'The user is clarifying a previous request.',
  },
]);

export const INTENT_VALUES: readonly Intent[] = Object.freeze(
  INTENT_HYPOTHESES.map(({ intent }) => intent),
);

export const INTENT_CANDIDATE_HYPOTHESES: readonly string[] = Object.freeze(
  INTENT_HYPOTHESES.map(({ hypothesis }) => hypothesis),
);

const hypothesisRegistry = new Map(
  INTENT_HYPOTHESES.map(({ hypothesis, intent }) => [hypothesis, intent]),
);
const intentRegistry = new Map(
  INTENT_HYPOTHESES.map(({ intent }) => [String(intent), intent]),
);

export const intentForHypothesis = (hypothesis: string): Intent => {
  const intent = hypothesisRegistry.get(hypothesis);
  if (!intent)
    throw new Error(`Intent model returned unknown hypothesis "${hypothesis}"`);

  return intent;
};

export const intentForValue = (value: string): Intent | undefined =>
  intentRegistry.get(value);

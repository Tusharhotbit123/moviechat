import type { ConversationState } from '@/interfaces/conversations';

export type ConversationReferenceSource =
  | 'ACTIVE_MOVIE'
  | 'LAST_RECOMMENDATION'
  | 'LAST_ASSISTANT_MOVIES'
  | 'LAST_COMPARISON'
  | 'NONE';

export interface ResolvedConversationReferences {
  detected: boolean;
  ambiguous: boolean;
  entities: string[];
  source: ConversationReferenceSource;
}

const singularReference =
  /\b(?:it|that|this\s+movie|that\s+movie|this\s+film|that\s+film)\b/i;
const pluralReference = /\b(?:them|those|these\s+(?:movies|films))\b/i;
const ordinalReference = /\b(?:the\s+)?(first|second)\s+one\b/i;

const latestList = (
  state: ConversationState,
): { entities: string[]; source: ConversationReferenceSource } => {
  if (state.lastAssistantMovies.length)
    return { entities: state.lastAssistantMovies, source: 'LAST_ASSISTANT_MOVIES' };
  if (state.lastRecommendation.length)
    return { entities: state.lastRecommendation, source: 'LAST_RECOMMENDATION' };
  if (state.lastComparedMovies.length)
    return { entities: state.lastComparedMovies, source: 'LAST_COMPARISON' };

  return { entities: [], source: 'NONE' };
};

export class ConversationReferenceResolver {
  static resolve(
    query: string,
    state: ConversationState,
  ): ResolvedConversationReferences {
    const ordinal = query.match(ordinalReference)?.[1]?.toLocaleLowerCase();
    if (ordinal) {
      const list = latestList(state);
      const index = ordinal === 'first' ? 0 : 1;
      const entity = list.entities[index];

      return {
        detected: true,
        ambiguous: !entity,
        entities: entity ? [entity] : [],
        source: list.source,
      };
    }

    if (pluralReference.test(query) && !singularReference.test(query)) {
      const list = latestList(state);

      return {
        detected: true,
        ambiguous: list.entities.length < 2,
        entities: [...list.entities],
        source: list.source,
      };
    }

    if (singularReference.test(query)) {
      if (state.activeMovie)
        return {
          detected: true,
          ambiguous: false,
          entities: [state.activeMovie],
          source: 'ACTIVE_MOVIE',
        };
      const list = latestList(state);

      return {
        detected: true,
        ambiguous: list.entities.length !== 1,
        entities: list.entities.length === 1 ? [...list.entities] : [],
        source: list.source,
      };
    }

    return { detected: false, ambiguous: false, entities: [], source: 'NONE' };
  }
}

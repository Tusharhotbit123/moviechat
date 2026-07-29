import {
  queryRouteSchema,
  type QueryRoute,
} from '@/interfaces/query-understanding';
import type { ConversationState } from '@/interfaces/conversations';
import { logger } from '@/logger';

const matches = (query: string, pattern: RegExp): boolean => pattern.test(query.trim());

/**
 * Lightweight capability classifier. It deliberately performs no entity
 * extraction, semantic planning, or retrieval selection.
 */
export class QueryRouter {
  static route(query: string, state?: ConversationState): QueryRoute {
    const startedAt = performance.now();
    const normalized = query.trim().replace(/\s+/g, ' ');
    let route: QueryRoute;

    if (matches(normalized, /^(?:help|what can you do|capabilities|version|how (?:does|do) (?:this app|moviechat) work)\??$/i))
      route = { capability: 'META', confidence: 0.99 };
    else if (matches(normalized, /^(?:(?:hi|hello|hey)(?:[,!]?\s+how are you)?|how are you|introduce yourself|who are you|thanks|thank you|goodbye|bye|what(?:'s| is) your favou?rite movie|favou?rite movie|reset|start over|new topic|clear context)[!?.]*$/i))
      route = { capability: 'GENERAL_CHAT', confidence: 0.99 };
    else if (matches(
      normalized,
      /\b(?:longer|shorter|brief|concise|medium length|no spoilers?|avoid spoilers?|spoilers? (?:are|is) (?:fine|okay|ok|allowed)|simple explanations?|detailed explanations?|diverse recommendations?|prefer (?:sci-fi|science fiction|comedy|horror|thriller|romance|drama|action|fantasy))\b/i,
    ))
      route = { capability: 'GENERAL_CHAT', confidence: 0.98 };
    else if (state?.lastComparedMovies.length
      && matches(normalized, /^(?:why|which (?:one|movie|series)(?: is better| has better .*)?)[!?.]*$/i))
      route = { capability: 'COMPARISON', confidence: 0.94 };
    else if (state?.lastAssistantMovies.length
      && matches(normalized, /\b(?:them|those|these)\b.*\b(?:rate|better|compare|difference)\b|\b(?:rate|better|compare|difference)\b.*\b(?:them|those|these)\b/i))
      route = { capability: 'COMPARISON', confidence: 0.92 };
    else if (state?.lastRecommendation.length
      && matches(normalized, /\bwhich one\b.*\bwatch\b|\bwhat about\b/i))
      route = { capability: 'RECOMMENDATIONS', confidence: 0.92 };
    else if (matches(normalized, /\b(?:compare|versus|vs\.?|which (?:one )?is better)\b/i))
      route = { capability: 'COMPARISON', confidence: 0.98 };
    else if (matches(normalized, /\b(?:movies?|films?)\s+(?:similar to|like)\b|\bfind\s+(?:me\s+)?(?:movies?|films?)\s+like\b|\bmovies?\s+with\b|^(?:list|show|find|sort)\b.*\b(?:movies?|films?)\b|\b(?:harry potter|wizarding world|lotr|x[\s-]?men|mcu)\s+(?:movies?|films?)\s*[!?.]*$/i))
      route = { capability: 'DISCOVERY', confidence: 0.96 };
    else if (matches(normalized, /\b(?:recommend|recommendation|suggest|rank|what should i watch|good (?:movies?|films?)|hidden gems?|underrated|top \d* ?(?:movies?|films?|horror|comedy|thriller|drama|sci-fi))\b/i)
      || matches(normalized, /^(?:good\s+)?(?:science fiction|sci-fi|family|horror|comedy|thriller|romance|romantic|drama|action)(?:\s+(?:movies?|films?))?[!?.]*$/i))
      route = { capability: 'RECOMMENDATIONS', confidence: 0.97 };
    else
      route = { capability: 'MOVIE_KNOWLEDGE', confidence: 0.82 };

    const validated = queryRouteSchema.parse(route);
    logger.info({
      query: normalized,
      ...validated,
      latencyMs: Math.round(performance.now() - startedAt),
    }, 'Query capability routed');

    return validated;
  }
}

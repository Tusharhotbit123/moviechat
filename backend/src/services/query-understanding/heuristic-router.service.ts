import {
  Intent,
  type Operation,
  type QueryPlan,
  type RetrievalStrategy,
} from '@/interfaces/query-understanding';
import type { NlpQueryAnalysis } from './nlp-query-analyzer.service.js';

interface Rule {
  intent: Intent;
  confidence: number;
  pattern: RegExp;
  strategy: RetrievalStrategy;
}

const RULES: Rule[] = [
  {
    intent: Intent.CLARIFICATION,
    confidence: 0.99,
    pattern:
      /^(?:\s*(?:and|also)\b|.*\b(?:what|how)\s+about\s+(?:it|that|this|the\s+other\s+one)\b|.*\b(?:who|what|when|where|why|how)\b.*\b(?:it|that\s+movie|this\s+movie|the\s+other\s+one)\b)/i,
    strategy: 'NONE',
  },
  {
    intent: Intent.GENERAL_CHAT,
    confidence: 0.99,
    pattern: /^\s*(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you)\b(?:[!,\s]+(?:how\s+are\s+you|how'?s\s+it\s+going))?[!.?\s]*$/i,
    strategy: 'NONE',
  },
  {
    intent: Intent.COMPARISON,
    confidence: 0.97,
    pattern: /\b(?:compare|comparison|versus|vs\.?|differences?\s+between)\b/i,
    strategy: 'COMPARISON',
  },
  {
    intent: Intent.RECOMMENDATION,
    confidence: 0.96,
    pattern: /\b(?:recommend|recommendation|suggest|what\s+should\s+(?:i|we)\s+watch)\b/i,
    strategy: 'CATALOG',
  },
  {
    intent: Intent.SECTION_QUERY,
    confidence: 0.97,
    pattern:
      /\b(?:summary|overview|synopsis|ending|plot|cast|awards?|ratings?|box\s+office|soundtrack|score|reviews?|reception)\b/i,
    strategy: 'SECTION',
  },
  {
    intent: Intent.MOVIE_FACT,
    confidence: 0.97,
    pattern: /\b(?:what\s+(?:did|do)\s+you\s+like|what\s+stands\s+out|favorite\s+(?:part|thing)|best\s+(?:part|thing)|most\s+(?:compelling|interesting|impressive))\b/i,
    strategy: 'HYBRID',
  },
  {
    intent: Intent.DISCOVERY,
    confidence: 0.96,
    pattern: /(?:\b(?:how\s+many|count|average|total)\b.*\b(?:movies?|films?|titles?)\b|\b(?:most|least)\s+(?:popular|rated|common|frequent)?\s*(?:movies?|films?|titles?)\b)/i,
    strategy: 'AGGREGATE',
  },
  {
    intent: Intent.DISCOVERY,
    confidence: 0.95,
    pattern:
      /^\s*(?:list|show|give\s+me)\s+(?:all|every|the\s+(?:complete|entire))\s+(?:movies?|films?|titles?)\s*[?.!]*$/i,
    strategy: 'CATALOG',
  },
  {
    intent: Intent.DISCOVERY,
    confidence: 0.93,
    pattern:
      /\b(?:movies?|films?)\b.*\b(?:from|in|after|before|under|over|directed\s+by|starring|about|with)\b/i,
    strategy: 'CATALOG',
  },
];

export class HeuristicRouterService {
  static route(query: string, analysis?: NlpQueryAnalysis): QueryPlan | null {
    if (analysis?.candidateIntent
      && analysis.confidence >= 0.92
      && !analysis.ambiguous)
      return HeuristicRouterService.buildAnalyzedPlan(query, analysis);
    if (
      /\b(?:sort|sorted|order(?:ed)?|group(?:ed)?|top\s+\d+|by\s+(?:decade|genre|language))\b/i.test(
        query,
      )
    )
      return null;
    const rule = RULES.find(({ pattern }) => pattern.test(query));
    if (!rule) return null;

    return HeuristicRouterService.buildPlan(query, rule.intent, rule.strategy);
  }

  private static buildAnalyzedPlan(
    query: string,
    analysis: NlpQueryAnalysis,
  ): QueryPlan {
    const intent = analysis.candidateIntent ?? Intent.MOVIE_FACT;
    const supportedFilters = Object.fromEntries(
      Object.entries(analysis.constraints)
        .filter(([key]) => [
          'genre',
          'language',
          'year',
          'runtime',
          'director',
          'actor',
          'award',
        ].includes(key)),
    );
    const filters = Object.keys(supportedFilters).length
      ? { type: 'METADATA_FILTER' as const, ...supportedFilters }
      : null;
    const operations: Operation[] = [];
    const entityScoped = [
      Intent.MOVIE_FACT,
      Intent.ENTITY_INFO,
      Intent.SECTION_QUERY,
      Intent.COMPARISON,
      Intent.SIMILAR_MOVIES,
      Intent.EXPLANATION,
      Intent.WHY_QUESTION,
      Intent.HOW_QUESTION,
      Intent.OPINION,
    ].includes(intent);
    if (entityScoped)
      operations.push(...analysis.entities.map((entity) => ({
        type: 'ENTITY_LOOKUP' as const,
        entity,
      })));
    if (filters) operations.push(filters);
    if (intent === Intent.DISCOVERY && !filters)
      operations.push({ type: 'CATALOG_SCAN' });
    if ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(intent)
      && !filters)
      operations.push({ type: 'CATALOG_SCAN' });
    const requiresVector = [
      Intent.MOVIE_FACT,
      Intent.ENTITY_INFO,
      Intent.SECTION_QUERY,
      Intent.COMPARISON,
      Intent.SIMILAR_MOVIES,
      Intent.EXPLANATION,
      Intent.WHY_QUESTION,
      Intent.HOW_QUESTION,
      Intent.OPINION,
    ].includes(intent)
      || ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(intent)
        && Boolean(filters));
    if ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(intent))
      operations.push({ type: 'SORT', field: 'popularity', direction: 'desc' });
    const count = Number(analysis.constraints.count ?? 0);
    if (count > 0) operations.push({ type: 'LIMIT', limit: Math.min(count, 50) });
    if (intent === Intent.DISCOVERY
      && /\b(?:how\s+many|count)\b/i.test(query))
      operations.push({ type: 'COUNT' });
    if (requiresVector) operations.push({ type: 'VECTOR_SEARCH' });

    const section = intent === Intent.SECTION_QUERY
      ? query.match(/\b(ending|runtime|budget|cast|director|awards?)\b/i)?.[1]?.toLowerCase()
        ?? 'summary'
      : null;
    const plan: QueryPlan = {
      intent,
      entities: analysis.entities,
      section,
      filters: supportedFilters,
      retrievalStrategy: operations.some(({ type }) => type === 'VECTOR_SEARCH')
        ? intent === Intent.SECTION_QUERY ? 'SECTION' : intent === Intent.COMPARISON
          ? 'COMPARISON' : 'HYBRID'
        : operations.some(({ type }) => type === 'COUNT' || type === 'GROUP_BY')
          ? 'AGGREGATE'
          : operations.length ? 'CATALOG' : 'NONE',
      needsClarification: intent === Intent.CLARIFICATION,
      rewrittenQuery: query.trim(),
      executionPlan: { operations },
    };

    return plan;
  }

  static buildPlan(
    query: string,
    intent: Intent,
    retrievalStrategy = HeuristicRouterService.strategyFor(intent),
  ): QueryPlan {
    const entities = HeuristicRouterService.extractEntities(query);

    return {
      intent,
      entities,
      section:
        intent === Intent.SECTION_QUERY
          ? (query.match(
              /\b(summary|overview|synopsis|ending|plot|cast|awards?|ratings?|box\s+office|soundtrack|score|reviews?|reception)\b/i,
            )?.[1]?.toLowerCase() ?? 'requested section')
          : null,
      filters: {},
      retrievalStrategy,
      needsClarification: intent === Intent.CLARIFICATION,
      rewrittenQuery: query.trim(),
      executionPlan: {
        operations: HeuristicRouterService.operationsFor(
          query,
          intent,
          retrievalStrategy,
          entities,
        ),
      },
    };
  }

  static fallback(query: string): QueryPlan {
    const normalized = query.trim();
    const unresolvedReference =
      /^(?:and|also)\b/i.test(normalized) ||
      /\b(?:what|how)\s+about\s+(?:it|that|this|the\s+other\s+one)\b/i.test(normalized) ||
      /\b(?:who|what|when|where|why|how)\b.*\b(?:it|that\s+movie|this\s+movie|the\s+other\s+one)\b/i.test(
        normalized,
      );
    if (!normalized || unresolvedReference)
      return HeuristicRouterService.buildPlan(query, Intent.CLARIFICATION, 'NONE');

    const section = normalized.match(
      /\b(plot|cast|awards?|reception|reviews?|soundtrack|score|production|release)\b/i,
    )?.[1]?.toLowerCase();
    const plan = HeuristicRouterService.buildPlan(
      query,
      section ? Intent.SECTION_QUERY : Intent.MOVIE_FACT,
      section ? 'SECTION' : 'HYBRID',
    );

    return { ...plan, section: section ?? null };
  }

  private static strategyFor(intent: Intent): RetrievalStrategy {
    if (intent === Intent.GENERAL_CHAT || intent === Intent.CLARIFICATION) return 'NONE';
    if (intent === Intent.COMPARISON) return 'COMPARISON';
    if (intent === Intent.SECTION_QUERY) return 'SECTION';
    if (intent === Intent.DISCOVERY || intent === Intent.RECOMMENDATION) return 'CATALOG';

    return 'HYBRID';
  }

  private static extractEntities(query: string): string[] {
    const leadingWords =
      /^(?:Who|What|When|Where|Why|How|Compare|Explain|Find|Give|List|Provide|Show|Summarize|Tell|Walk|Recommend)\s+/;

    const explicitMovie = query.match(/\b(?:summary|overview|synopsis|ending|plot)\s+(?:of|for)\s+(?:the\s+movie\s+|the\s+film\s+)?([^?.!]+)|\b(?:movie|film)\s+([^?.!]+)\s*[?.!]*$/i);
    const explicitEntity = (explicitMovie?.[1] ?? explicitMovie?.[2])?.trim();
    const capitalized = [...query.matchAll(/\b[A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*)*\b/g)]
      .map(([value]) => value.replace(leadingWords, '').trim())
      .filter(
        (value) =>
          value.length > 1 &&
          !/^(?:I|The|A|An|Who|What|When|Where|Why|How|Compare|Explain|Find|Give|List|Provide|Show|Summarize|Tell|Walk|Recommend)$/i.test(
            value,
          ),
      );

    return [...new Set([...(explicitEntity ? [explicitEntity] : []), ...capitalized])];
  }

  private static operationsFor(
    query: string,
    intent: Intent,
    strategy: RetrievalStrategy,
    entities: string[],
  ): Operation[] {
    if (intent === Intent.GENERAL_CHAT || intent === Intent.CLARIFICATION) return [];
    if (intent === Intent.DISCOVERY) {
      const operations: Operation[] = [];
      const year = query.match(/\b(?:19|20)\d{2}\b/)?.[0];
      if (year) operations.push({ type: 'METADATA_FILTER', year: Number(year) });
      const director =
        query.match(/\b(?:directed\s+by|by)\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*)*)/)?.[1] ??
        query.match(/\bhow\s+many\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*)*)\s+movies?\b/i)?.[1] ??
        query.match(/\b([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*)*)\s+movies?\s+(?:about|involving|featuring)\b/)?.[1];
      if (director) operations.push({ type: 'METADATA_FILTER', director: director.replace(/^(?:find|show|list)\s+/i, '') });
      const genre = query.match(
        /\b(action|adventure|animation|comedy|crime|documentary|drama|fantasy|horror|mystery|romance|sci-fi|science\s+fiction|thriller|western)\s+movies?\b/i,
      )?.[1];
      if (genre) operations.push({ type: 'METADATA_FILTER', genre: genre.toLowerCase() });
      if (!operations.length) operations.push({ type: 'CATALOG_SCAN' });
      if (strategy === 'AGGREGATE') operations.push({ type: 'COUNT' });
      else if (operations[0]?.type === 'METADATA_FILTER' && /\b(?:about|involving|themes?|plot|story)\b/i.test(query))
        operations.push({ type: 'VECTOR_SEARCH' });

      return operations;
    }

    const lookups: Operation[] = entities.map((entity) => ({
      type: 'ENTITY_LOOKUP',
      entity,
    }));
    if (intent === Intent.MOVIE_FACT) {
      const subjective = /\b(?:like|favorite|stands?\s+out|best|compelling|interesting|impressive)\b/i.test(query);

      return subjective ? [...lookups, { type: 'VECTOR_SEARCH' }] : lookups.length ? lookups : [{ type: 'VECTOR_SEARCH' }];
    }
    if (
      intent === Intent.SECTION_QUERY ||
      intent === Intent.COMPARISON ||
      intent === Intent.RECOMMENDATION
    )
      return [...lookups, { type: 'VECTOR_SEARCH' }];

    return [{ type: 'VECTOR_SEARCH' }];
  }
}

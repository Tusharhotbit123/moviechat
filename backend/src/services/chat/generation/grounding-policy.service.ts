import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import { Intent } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import { MIN_USABLE_RETRIEVAL_SCORE } from '@/interfaces/retrieval';

const FACTUAL_TASKS = new Set<QueryAnalysisResult['task']>([
  'RAG_QUESTION',
  'METADATA_QUERY',
  'DATABASE_STATISTICS',
  'MOVIE_RECOMMENDATION',
  'MOVIE_COMPARISON',
  'FOLLOW_UP_CONVERSATION',
]);

const REQUIREMENTS: Readonly<Record<QueryAnalysisResult['task'], {
  minimumChunks: number;
  minimumConfidence: number;
}>> = {
  GREETING: { minimumChunks: 0, minimumConfidence: 0 },
  CASUAL_CONVERSATION: { minimumChunks: 0, minimumConfidence: 0 },
  UNKNOWN_QUERY: { minimumChunks: 0, minimumConfidence: 0 },
  FOLLOW_UP_CONVERSATION: { minimumChunks: 1, minimumConfidence: 0.3 },
  RAG_QUESTION: { minimumChunks: 1, minimumConfidence: 0.32 },
  METADATA_QUERY: { minimumChunks: 1, minimumConfidence: 0.45 },
  DATABASE_STATISTICS: { minimumChunks: 1, minimumConfidence: 0.5 },
  MOVIE_RECOMMENDATION: { minimumChunks: 2, minimumConfidence: 0.38 },
  MOVIE_COMPARISON: { minimumChunks: 2, minimumConfidence: 0.4 },
};

const words = (value: string): string[] =>
  value.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];

const normalize = (value: string): string =>
  value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();

const safeText = (value: string): string =>
  [...value.normalize('NFKC')]
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;

      return code === 9 || code === 10 || code >= 32 && code !== 127;
    })
    .join('')
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;');

const metadataStrings = (value: unknown, depth = 0): string[] => {


  if (typeof value === 'string') return value.length <= 300 ? [value] : [];
  if (depth >= 3 || value === null || typeof value !== 'object') return [];

  return (Array.isArray(value) ? value : Object.values(value)).flatMap((item) =>
    metadataStrings(item, depth + 1),
  );
};


const SENTENCE_LEADING_WORDS = new Set([
  'a', 'an', 'and', 'as', 'for', 'here', 'if', 'in', 'it', 'one', 'that',
  'the', 'these', 'this', 'those', 'to', 'when', 'while', 'with', 'you', 'your',
]);

export type EvidenceGateDecision = Readonly<{
  allowed: boolean;
  reason: string;
}>;

export class GroundingPolicy {


  static evaluate(
    analysis: QueryAnalysisResult,
    retrieval: RetrievalEngineResult,
  ): EvidenceGateDecision {


    if (analysis.intent === Intent.CLARIFICATION || !FACTUAL_TASKS.has(analysis.task))
      return { allowed: true, reason: 'not-grounded' };


    const requirement = REQUIREMENTS[analysis.task];
    const structurallyValid = retrieval.chunks.filter(({ score, source, text }) =>
      Number.isFinite(score)
      && Boolean(source.trim())
      && Boolean(text.trim()));

    if (structurallyValid.length < requirement.minimumChunks)
      return { allowed: false, reason: 'insufficient-chunks' };

    const usableConfidence = structurallyValid.slice(0, 3)
      .reduce((sum, { score }) => sum + score, 0)
      / Math.min(3, structurallyValid.length);
    if (usableConfidence < Math.max(
      MIN_USABLE_RETRIEVAL_SCORE,
      requirement.minimumConfidence,
    ))
      return { allowed: false, reason: 'low-confidence' };

    if (analysis.task === 'MOVIE_COMPARISON') {
      const requestedIds = new Set(
        analysis.entities
          .filter(({ type, resolvedId }) => type === 'MOVIE' && resolvedId)
          .map(({ resolvedId }) => resolvedId),
      );


      const retrievedIds = new Set(
        retrieval.chunks.map(({ movieId }) => movieId).filter(Boolean),
      );
      if (requestedIds.size >= 2 && [...requestedIds].some((id) => !retrievedIds.has(id)))
        return { allowed: false, reason: 'incomplete-comparison-evidence' };
    }

    return { allowed: true, reason: 'sufficient-evidence' };
  }
}

/**
 * Buffers factual output to sentence boundaries so unsupported claims are never
 * user-visible. Non-factual conversation remains token-streamed.
 */
export type GroundedResponseState = {
  pending: string;
  emitted: string;
  corpus: string;
  corpusWords: Set<string>;
  allowedNames: readonly string[];
  allowedMovieTitles: readonly string[];
  grounded: boolean;
  analysis: QueryAnalysisResult;
};

export class GroundedResponseStream {
  static create(
    analysis: QueryAnalysisResult,
    retrieval: RetrievalEngineResult,
  ): GroundedResponseState {
    const grounded = analysis.intent !== Intent.CLARIFICATION
      && FACTUAL_TASKS.has(analysis.task);
    const corpus = normalize([
      analysis.entities.map(({ normalizedValue }) => normalizedValue).join('\n'),
      retrieval.chunks.map(({ movieTitle, text }) => `${movieTitle ?? ''}\n${text}`).join('\n'),
    ].join('\n'));
    const allowedNames = [
      ...analysis.entities.map(({ normalizedValue }) => normalize(normalizedValue)),
      ...retrieval.chunks.flatMap(({ movieTitle, metadata }) => [
        movieTitle,
        ...metadataStrings(metadata),
      ]),
    ].filter((value): value is string => Boolean(value)).map(normalize);
    const allowedMovieTitles = [...new Set(
      retrieval.chunks.map(({ movieTitle }) => movieTitle).filter(
        (value): value is string => Boolean(value),
      ).map(normalize),
    )];

    return {
      pending: '',
      emitted: '',
      corpus,
      corpusWords: new Set(words(corpus)),
      allowedNames,
      allowedMovieTitles,
      grounded,
      analysis,
    };
  }

  static push(state: GroundedResponseState, token: string): string[] {
    const safe = safeText(token);
    if (!state.grounded) {
      state.emitted += safe;

      return safe ? [safe] : [];
    }
    state.pending += safe;
    const output: string[] = [];
    while (true) {
      const boundary = state.pending.search(/(?:[.!?](?:["'”’)]*)\s+|\n{2,})/u);
      if (boundary < 0) break;
      const match = state.pending.slice(boundary).match(/^(?:[.!?](?:["'”’)]*)\s+|\n{2,})/u)?.[0] ?? '';
      const end = boundary + match.length;
      const segment = state.pending.slice(0, end);
      state.pending = state.pending.slice(end);
      if (GroundedResponseStream.supported(state, segment)) {
        state.emitted += segment;
        output.push(segment);
      }
    }

    return output;
  }

  static finish(state: GroundedResponseState): string[] {
    const segment = state.pending;
    state.pending = '';
    if (!segment || !GroundedResponseStream.supported(state, segment)) return [];
    state.emitted += segment;

    return [segment];
  }

  static response(state: GroundedResponseState): string {
    return state.emitted;
  }

  private static supported(state: GroundedResponseState, segment: string): boolean {


    const normalized = normalize(segment);

    if (!normalized) return false;
    if (/\b(?:i do not|i don't|not enough|cannot verify|not certain|unclear)\b/iu.test(segment))
      return true;
    const years = segment.match(/\b(?:18|19|20)\d{2}\b/gu) ?? [];
    if (years.some((year) => !state.corpus.includes(year))) return false;
    const names = segment.match(/\b[\p{Lu}][\p{L}\p{M}'’.-]+(?:\s+[\p{Lu}][\p{L}\p{M}'’.-]+)+\b/gu) ?? [];
    if (names.some((name) => {
      const candidate = normalize(name);
      if (state.corpus.includes(candidate)
        || state.allowedNames.some((allowed) => allowed.includes(candidate))) return false;
      const firstWord = words(candidate)[0] ?? '';
      if (SENTENCE_LEADING_WORDS.has(firstWord)) return false;

      return true;
    })) return false;


    if (state.analysis.task === 'MOVIE_RECOMMENDATION') {
      const movieTitles = state.allowedMovieTitles;
      if (!movieTitles.some((title) => normalized.includes(title))) return false;
      const emphasized = [...segment.matchAll(/(?:\*\*|__|`)(.+?)(?:\*\*|__|`)/gu)]
        .map((match) => normalize(match[1] ?? ''));
      if (emphasized.some((title) => title
        && !movieTitles.some((allowed) => allowed === title))) return false;
    }
    const meaningful = [...new Set(words(segment))].filter((word) =>
      !new Set(['that', 'this', 'with', 'from', 'have', 'film', 'movie', 'would', 'could', 'about']).has(word),
    );
    const overlap = meaningful.filter((word) => state.corpusWords.has(word)).length;

    return overlap >= Math.min(2, Math.max(1, meaningful.length));
  }
}

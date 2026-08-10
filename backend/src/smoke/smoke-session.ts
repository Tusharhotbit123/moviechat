import type { RetrievedChunk } from '@/interfaces/rag';
import { ConversationStateService } from '@/services/chat/conversation/conversation-state.service.js';
import { TurnOrchestrator } from '@/services/chat/conversation/conversation-pipeline.service.js';
import type { SmokeTurn } from './smoke.types.js';

const movieTitles = (
  structuredData: Record<string, unknown>,
  sources: RetrievedChunk[],
): string[] => {
  const rows = Array.isArray(structuredData.movies)
    ? structuredData.movies as Array<Record<string, unknown>>
    : [];

  return [...new Set([
    ...rows.map(({ title }) => typeof title === 'string' ? title : ''),
    ...sources.map(({ title }) => title.replace(/\s+\(film\)$/i, '').trim()),
  ].filter(Boolean))];
};

export class SmokeSession {
  private state = ConversationStateService.empty();
  private readonly history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  async turn(query: string): Promise<SmokeTurn> {
    const result = await TurnOrchestrator.run({
      query,
      history: this.history,
      state: this.state,
    });
    if (!result.plan)
      throw new Error(`${result.status}: ${result.error ?? 'planning failed'}`);
    this.state = result.stateAfter;
    this.history.push(
      { role: 'user', content: query },
      { role: 'assistant', content: result.answer },
    );
    const evidence = result.execution?.context?.evidence
      ?? result.execution?.evidence?.items
      ?? [];

    return {
      query,
      plan: result.plan,
      resolvedMovies: movieTitles(
        result.execution?.structuredData ?? {},
        result.sources,
      ),
      evidenceSections: [...new Set(evidence
        .map(({ section }) => section)
        .filter((section): section is string => Boolean(section)))],
      retrievedChunks: result.sources.length,
      answer: result.answer,
      fallback: result.status !== 'SUCCESS'
        && result.status !== 'NEEDS_CLARIFICATION',
      stateBefore: result.stateBefore,
      stateAfter: result.stateAfter,
    };
  }
}

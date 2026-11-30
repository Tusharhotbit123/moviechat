import { ChatPipeline } from '@/services/chat/chat-pipeline.service.js';
import type { SmokeTurn } from './smoke.types.js';

/** A smoke-test conversation: runs turns through the pipeline and keeps the history. */
export class SmokeSession {
  private readonly history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  async turn(query: string): Promise<SmokeTurn> {
    const result = await ChatPipeline.run({ query, history: this.history });
    this.history.push(
      { role: 'user', content: query },
      { role: 'assistant', content: result.answer },
    );
    // Source titles read "Movie — Section" (chunks) or "Movie" (catalog facts and lookup rows).
    const titles = result.sources.map(({ title }) => title.split(' — '));

    return {
      query,
      resolvedMovies: [...new Set(titles.map(([movie]) => movie!.trim()))],
      evidenceSections: [
        ...new Set(titles.flatMap(([, section]) => (section ? [section] : []))),
      ],
      retrievedChunks: result.sources.length,
      answer: result.answer,
      fallback: result.status !== 'SUCCESS',
    };
  }
}

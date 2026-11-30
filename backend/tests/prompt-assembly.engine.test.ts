import { describe, expect, it } from 'vitest';
import type { CompactRetrievedChunk } from '@/interfaces/retrieval';
import type { MovieFacts } from '@/repositories/catalog';
import {
  factLine,
  PromptAssemblyEngine,
  SYSTEM_PROMPT,
} from '@/services/chat/prompt-assembly';

const facts: MovieFacts = {
  movieId: 'movie-1',
  title: 'Arrival',
  wikipediaUrl: 'https://en.wikipedia.org/wiki/Arrival_(film)',
  year: 2016,
  runtimeMinutes: 116,
  genres: ['Science fiction'],
  directors: ['Denis Villeneuve'],
  cast: ['Amy Adams', 'Jeremy Renner'],
  writers: ['Eric Heisserer'],
  producers: [],
  composers: ['Jóhann Jóhannsson'],
  cinematographers: [],
  editors: [],
  releaseDate: '2016-09-01',
  language: 'English',
  country: 'United States',
  budget: 47_000_000,
  boxOffice: 203_400_000,
};

const chunk = (id: string, text: string): CompactRetrievedChunk => ({
  id,
  movieTitle: 'Arrival',
  score: 0.8,
  source: 'https://en.wikipedia.org/wiki/Arrival_(film)',
  section: 'Plot',
  text,
});

describe('Prompt Assembly Engine', () => {
  it('sends only the question when there is no evidence', () => {
    const result = PromptAssemblyEngine.assemble({
      question: 'Hello!',
      chunks: [],
      facts: [],
      related: [],
      history: [],
    });

    expect(result.systemPrompt).toBe(SYSTEM_PROMPT);
    expect(result.userPrompt).toBe('<sources>none</sources>\n\nQuestion: Hello!');
    expect(result.references).toEqual([]);
  });

  it('labels facts F1… and chunks 1… and groups chunks by movie', () => {
    const result = PromptAssemblyEngine.assemble({
      question: 'Who directed Arrival?',
      chunks: [
        chunk('c1', 'A linguist is recruited.'),
        chunk('c2', 'Twelve shells land.'),
      ],
      facts: [facts],
      related: [],
      history: [],
    });

    expect(result.references.map(({ ref }) => ref)).toEqual(['F1', '1', '2']);
    expect(result.evidenceIds).toEqual(['c1', 'c2']);
    expect(result.userPrompt).toContain('[F1] Arrival (2016)');
    expect(result.userPrompt).toContain('<movie title="Arrival">');
    expect(result.userPrompt).toContain('[1] (Plot) A linguist is recruited.');
  });

  it('writes full credits into the fact line', () => {
    const line = factLine(facts);

    expect(line).toContain('directed by Denis Villeneuve');
    expect(line).toContain('cast: Amy Adams, Jeremy Renner');
    expect(line).toContain('music by Jóhann Jóhannsson');
    expect(line).toContain('box office $203.4 million');
  });

  it('keeps recent history and never starts with an assistant turn', () => {
    const result = PromptAssemblyEngine.assemble({
      question: 'Who directed it?',
      chunks: [],
      facts: [],
      related: [],
      history: [
        { role: 'assistant', content: 'Welcome!' },
        { role: 'user', content: 'Tell me about Arrival' },
        { role: 'assistant', content: 'Arrival is a 2016 film.' },
      ],
    });

    expect(result.history.map(({ role }) => role)).toEqual(['user', 'assistant']);
  });
});

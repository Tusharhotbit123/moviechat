import { describe, expect, it } from 'vitest';
import {
  ChunkGenerator,
  chunkContextHeader,
  cleanSectionText,
  embeddingText,
  packSection,
} from '@/services/knowledge/wikipedia/chunk-generator.service.js';

const sentence = (index: number) =>
  `Sentence number ${index} describes one event in the story of the film.`;

describe('chunk generator', () => {
  it('keeps every chunk within the character limit', () => {
    const text = Array.from({ length: 40 }, (_, index) => sentence(index)).join(' ');
    const chunks = packSection(text, 300);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(300);
  });

  it('repeats the last sentence of a chunk at the start of the next', () => {
    const text = Array.from({ length: 12 }, (_, index) => sentence(index)).join(' ');
    const [first, second] = packSection(text, 300);
    const lastOfFirst = first!.split(/(?<=\.)\s+/u).at(-1)!;

    expect(second!.startsWith(lastOfFirst)).toBe(true);
  });

  it('keeps all of the original text', () => {
    const sentences = Array.from({ length: 20 }, (_, index) => sentence(index));
    const joined = packSection(sentences.join(' '), 250).join(' ');

    for (const value of sentences) expect(joined).toContain(value);
  });

  it('keeps paragraph breaks inside a chunk', () => {
    expect(packSection('First paragraph.\n\nSecond paragraph.', 300)).toEqual([
      'First paragraph.\n\nSecond paragraph.',
    ]);
  });

  it('splits long infobox sections on line boundaries', () => {
    const infobox = Array.from(
      { length: 30 },
      (_, index) => `field ${index}: value ${index}`,
    ).join('\n');
    const chunks = packSection(infobox, 120);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(120);
      for (const line of chunk.split('\n'))
        expect(line).toMatch(/^field \d+: value \d+$/u);
    }
  });

  it('removes Wikipedia edit links and spaces before punctuation', () => {
    expect(cleanSectionText('[ edit ]\nNear Saturn . It ends , finally.')).toBe(
      'Near Saturn. It ends, finally.',
    );
  });

  it('adds a title and section header for embedding only', () => {
    const [chunk] = ChunkGenerator.generate({
      title: 'Interstellar',
      releaseYear: 2014,
      imdbId: null,
      wikipediaUrl: 'https://en.wikipedia.org/wiki/Interstellar_(film)',
      pageId: 1,
      revisionId: 2,
      infobox: {},
      sections: [{ name: 'Plot', order: 1, content: 'Cooper leaves Earth.' }],
    });

    expect(chunk?.content).toBe('Cooper leaves Earth.');
    expect(chunk?.metadata.contextHeader).toBe('Interstellar (2014) — Plot');
    expect(embeddingText(chunk?.metadata.contextHeader as string, chunk!.content)).toBe(
      'Interstellar (2014) — Plot\nCooper leaves Earth.',
    );
    expect(chunkContextHeader('Untitled', null, 'Lead')).toBe('Untitled — Lead');
  });
});

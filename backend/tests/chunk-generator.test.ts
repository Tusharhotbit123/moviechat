import { describe, expect, it } from 'vitest';
import {
  ChunkGenerator,
  chunkContextHeader,
  cleanSectionText,
  embeddingText,
  infoboxText,
  joinChunks,
  MIN_CHUNK_CHARACTERS,
  packSection,
} from '@/services/knowledge/wikipedia/chunk-generator.service.js';

const sentence = (index: number) =>
  `Sentence number ${index} describes one event in the story of the film.`;

describe('chunk generator', () => {
  it('keeps every chunk within the limit, plus at most one merged short tail', () => {
    const text = Array.from({ length: 40 }, (_, index) => sentence(index)).join(' ');
    const chunks = packSection(text, 300);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks.slice(0, -1))
      expect(chunk.length).toBeLessThanOrEqual(300);
    expect(chunks.at(-1)!.length).toBeLessThanOrEqual(300 + MIN_CHUNK_CHARACTERS);
  });

  it('merges a short trailing fragment into the previous chunk', () => {
    const text = `${'A long sentence about the plot of the film. '.repeat(6).trim()} Short end.`;
    const chunks = packSection(text, 270);

    expect(chunks.at(-1)).toMatch(/Short end\.$/u);
    for (const chunk of chunks) expect(chunk.length).toBeGreaterThan(20);
  });

  it('keeps decimals and file names whole when splitting sentences', () => {
    const text = `It grossed $312.9 million worldwide. ${'Filler sentence for length. '.repeat(10)}The poster is poster.jpg here.`;
    const joined = packSection(text, 120).join(' ');

    expect(joined).toContain('$312.9 million');
    expect(joined).toContain('poster.jpg');
  });

  it('repairs decimals and file names broken by the old splitter, and drops photo captions', () => {
    expect(
      cleanSectionText(
        'It grossed $312. 9 million.\n( L to R ) Christian Bale (pictured in 2019), Gary Oldman\nimage: Poster. jpg',
      ),
    ).toBe('It grossed $312.9 million.\nimage: Poster.jpg');
  });

  it('builds the infobox without poster fields or template markup', () => {
    expect(
      infoboxText({
        name: 'Knives Out',
        image: 'Knives Out poster.jpeg',
        alt: 'A library',
        caption: 'Theatrical release poster',
        director: 'Rian Johnson',
        starring: '{{Plainlist|\n* Daniel Craig\n* Chris Evans\n}}',
        gross: '$312. 9 million',
      }),
    ).toBe(
      'director: Rian Johnson\nstarring: Daniel Craig, Chris Evans\ngross: $312.9 million',
    );
  });

  it('drops reference sections and rebuilds the infobox from its fields', () => {
    const chunks = ChunkGenerator.generate({
      title: 'Knives Out',
      releaseYear: 2019,
      imdbId: null,
      wikipediaUrl: '',
      pageId: 1,
      revisionId: 1,
      infobox: { image: 'poster.jpeg', director: 'Rian Johnson' },
      sections: [
        {
          name: 'Infobox',
          order: 0,
          content: 'image: poster. jpeg\ndirector: Rian Johnson',
        },
        { name: 'Plot', order: 1, content: 'Harlan Thrombey is found dead.' },
        { name: 'Citations', order: 2, content: 'Archived from the original.' },
        { name: 'References', order: 3, content: 'Retrieved 2020.' },
      ],
    });

    expect(chunks.map(({ metadata }) => metadata.section)).toEqual(['Infobox', 'Plot']);
    expect(chunks[0]!.content).toBe('director: Rian Johnson');
  });

  it('rebuilds a section from its chunks without duplicating the overlap', () => {
    const text = Array.from({ length: 20 }, (_, index) => sentence(index)).join(' ');
    const chunks = packSection(text, 300);

    expect(joinChunks(chunks)).toBe(text);
    // Re-chunking the rebuilt text gives the same chunks (rechunk is repeatable).
    expect(packSection(joinChunks(chunks), 300)).toEqual(chunks);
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
      expect(chunk.length).toBeLessThanOrEqual(120 + MIN_CHUNK_CHARACTERS);
      for (const line of chunk.split('\n'))
        expect(line).toMatch(/^field \d+: value \d+$/u);
    }
  });

  it('removes Wikipedia edit links and spaces before punctuation', () => {
    expect(cleanSectionText('[ edit ]\nNear Saturn . It ends , finally.')).toBe(
      'Near Saturn. It ends, finally.',
    );
    expect(cleanSectionText('[ edit | edit source ] Near Saturn.')).toBe('Near Saturn.');
    expect(packSection(cleanSectionText('[ edit | edit source ]'))).toEqual([]);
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

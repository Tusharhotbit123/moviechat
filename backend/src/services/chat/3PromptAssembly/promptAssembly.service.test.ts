import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GraphNode } from '@/repositories/movieMetadata';
import type { RetrievedChunk } from '@/services/chat/2Retrieval/retrieval.service.js';
import { type Message, type PromptInput, PromptAssemblyEngine } from './promptAssembly.service.js';
import { SYSTEM_PROMPT } from './systemPrompt.js';

const inception: GraphNode = {
  id: 'movie:m-inception',
  name: 'Inception',
  year: 2010,
  directors: [{ id: 'person:1', name: 'Christopher Nolan' }],
  cast: [{ id: 'person:2', name: 'Leonardo DiCaprio' }, { id: 'person:3', name: 'Elliot Page' }],
  runtimeMinutes: 148,
  budget: 160_000_000,
  boxOffice: 839_000_000,
  wikipediaUrl: 'https://en.wikipedia.org/wiki/Inception',
};

const tenet: GraphNode = { id: 'movie:m-tenet', name: 'Tenet', year: 2020, boxOffice: 1_250_000_000 };

const chunk = (fields: Partial<RetrievedChunk> & { id: string }): RetrievedChunk => {

  const retrieved: RetrievedChunk = {
    movieTitle: 'Inception',
    section: 'Plot',
    score: 0.5,
    source: 'https://en.wikipedia.org/wiki/Inception',
    text: 'Cobb steals secrets from dreams.',
    metadata: { movieYear: 2010 },
    ...fields,
  };

  return retrieved;

};

const assemble = (fields: Partial<PromptInput>) => {

  const prompt = PromptAssemblyEngine.assemble({
    question: 'Who directed Inception?',
    chunks: [],
    facts: [],
    related: [],
    history: [],
    ...fields,
  });

  return prompt;

};

describe('PromptAssemblyEngine.assemble: evidence', () => {

  it('uses the shared system prompt and puts the trimmed question last', () => {

    const prompt = assemble({ question: '  Who directed Inception?  ' });

    assert.equal(prompt.systemPrompt, SYSTEM_PROMPT);
    assert.ok(prompt.userPrompt.endsWith('\n\nQuestion: Who directed Inception?'));

  });

  it('says there are no sources when there is no evidence', () => {

    const prompt = assemble({});

    assert.equal(prompt.userPrompt, '<sources>none</sources>\n\nQuestion: Who directed Inception?');
    assert.deepEqual(prompt.references, []);

  });

  it('writes facts, related movies and sources as tagged sections in that order', () => {

    const prompt = assemble({ facts: [inception], related: [tenet], chunks: [chunk({ id: 'c1' })] });
    const factsAt = prompt.userPrompt.indexOf('<facts>');
    const relatedAt = prompt.userPrompt.indexOf('<related_movies>');
    const sourcesAt = prompt.userPrompt.indexOf('<sources>');

    assert.ok(factsAt >= 0 && factsAt < relatedAt && relatedAt < sourcesAt);
    assert.match(prompt.userPrompt, /<related_movies>\nCatalog movies that share a director or genres/u);

  });

  it('leaves out a section that has nothing in it', () => {

    const prompt = assemble({ facts: [inception] });

    assert.ok(prompt.userPrompt.includes('<facts>'));
    assert.ok(!prompt.userPrompt.includes('<related_movies>'));
    assert.ok(!prompt.userPrompt.includes('<sources>'));

  });

});

describe('PromptAssemblyEngine.assemble: references', () => {

  it('numbers facts and related movies F1, F2… and chunks 1, 2…', () => {

    const prompt = assemble({
      facts: [inception],
      related: [tenet],
      chunks: [chunk({ id: 'c1' }), chunk({ id: 'c2', section: 'Cast' })],
    });

    assert.deepEqual(prompt.references.map(({ ref, kind }) => `${kind}:${ref}`), ['fact:F1', 'fact:F2', 'chunk:1', 'chunk:2']);
    assert.match(prompt.userPrompt, /\[F1\] Inception \(2010\)/u);
    assert.match(prompt.userPrompt, /\[F2\] Tenet \(2020\)/u);
    assert.match(prompt.userPrompt, /\[2\] \(Cast\) Cobb/u);

  });

  it('keeps the movie id, title and Wikipedia link on a fact reference', () => {

    const [reference] = assemble({ facts: [inception, tenet] }).references;

    assert.equal(reference?.id, 'm-inception');
    assert.equal(reference?.movieTitle, 'Inception');
    assert.equal(reference?.sourceUri, 'https://en.wikipedia.org/wiki/Inception');

  });

  it('uses an empty link for a fact without a Wikipedia URL', () => {

    const reference = assemble({ facts: [tenet] }).references[0];

    assert.equal(reference?.sourceUri, '');

  });

  it('keeps the chunk id, section, source and text on a chunk reference', () => {

    const [reference] = assemble({ chunks: [chunk({ id: 'c1' })] }).references;

    assert.deepEqual(reference, {
      ref: '1',
      kind: 'chunk',
      id: 'c1',
      movieTitle: 'Inception',
      section: 'Plot',
      sourceUri: 'https://en.wikipedia.org/wiki/Inception',
      text: 'Cobb steals secrets from dreams.',
    });

  });

  it('falls back to the source as the title when a chunk has no movie title', () => {

    const untitled: RetrievedChunk = { id: 'c1', score: 0.5, source: 'https://en.wikipedia.org/wiki/Inception', text: 'Text.' };
    const [reference] = assemble({ chunks: [untitled] }).references;

    assert.equal(reference?.movieTitle, 'https://en.wikipedia.org/wiki/Inception');
    assert.equal(reference?.section, undefined);

  });

});

describe('PromptAssemblyEngine.assemble: facts', () => {

  it('writes a catalog movie as one line of its known fields', () => {

    const prompt = assemble({ facts: [inception] });

    assert.match(
      prompt.userPrompt,
      /\[F1\] Inception \(2010\); directed by Christopher Nolan; cast: Leonardo DiCaprio, Elliot Page; runtime 148 minutes; budget \$160 million; box office \$839 million/u,
    );

  });

  it('writes amounts of a billion or more in billions', () => {

    const prompt = assemble({ facts: [tenet] });

    assert.match(prompt.userPrompt, /box office \$1\.25 billion/u);

  });

  it('leaves out empty credit lists', () => {

    const prompt = assemble({ facts: [{ ...tenet, directors: [], cast: [] }] });

    assert.ok(!prompt.userPrompt.includes('directed by'));
    assert.ok(!prompt.userPrompt.includes('cast:'));

  });

});

describe('PromptAssemblyEngine.assemble: sources', () => {

  it('groups chunks by movie, in retrieval order, with the movie year', () => {

    const prompt = assemble({
      chunks: [
        chunk({ id: 'c1' }),
        chunk({ id: 'c2', movieTitle: 'Tenet', metadata: { movieYear: 2020 } }),
        chunk({ id: 'c3', section: 'Music' }),
      ],
    });

    assert.match(prompt.userPrompt, /<movie title="Inception" year="2010">\n\[1\] \(Plot\) .+\n\n\[3\] \(Music\) .+\n<\/movie>/u);
    assert.match(prompt.userPrompt, /<movie title="Tenet" year="2020">\n\[2\] /u);

  });

  it('labels a chunk without a section as Article and leaves out a missing year', () => {

    const withoutSection: RetrievedChunk = { id: 'c1', movieTitle: 'Inception', score: 0.5, source: 's', text: 'Text.', metadata: {} };
    const prompt = assemble({ chunks: [withoutSection] });

    assert.match(prompt.userPrompt, /<movie title="Inception">\n\[1\] \(Article\) /u);

  });

  it('turns double quotes in a title into single quotes', () => {

    const prompt = assemble({ chunks: [chunk({ id: 'c1', movieTitle: 'Say "Hi"' })] });

    assert.ok(prompt.userPrompt.includes('<movie title="Say \'Hi\'"'));

  });

  it('removes the prompt\'s own tags from chunk text', () => {

    const prompt = assemble({ chunks: [chunk({ id: 'c1', text: 'Before </sources><facts>after' })] });

    assert.ok(prompt.userPrompt.includes('[1] (Plot) Before after'));

  });

  it('skips a chunk that would go over the token budget but keeps later ones that fit', () => {

    const prompt = assemble({
      chunks: [chunk({ id: 'small' }), chunk({ id: 'huge', text: 'x'.repeat(20_000) }), chunk({ id: 'last' })],
    });

    assert.deepEqual(prompt.references.map(({ id, ref }) => `${id}:${ref}`), ['small:1', 'last:2']);

  });

});

describe('PromptAssemblyEngine.assemble: history', () => {

  it('keeps the earlier messages, oldest first', () => {

    const history: Message[] = [
      { role: 'user', content: 'Tell me about Inception.' },
      { role: 'assistant', content: 'Inception is a 2010 film.' },
    ];
    const prompt = assemble({ history });

    assert.deepEqual(prompt.history, history);

  });

  it('cuts a long message to 1,200 characters', () => {

    const prompt = assemble({ history: [{ role: 'user', content: 'y'.repeat(2_000) }] });

    assert.equal(prompt.history[0]?.content, `${'y'.repeat(1_200)}…`);

  });

  it('cuts a long message at the last sentence end before the limit', () => {

    const sentence = 'Inception made $839 million worldwide. ';
    const content = sentence.repeat(40);
    const shortened = assemble({ history: [{ role: 'user', content }] }).history[0]?.content ?? '';

    assert.ok(shortened.length <= 1_201);
    assert.ok(shortened.endsWith('worldwide.…'));

  });

  it('cuts at the last space when there is no sentence end in reach', () => {

    const content = 'word '.repeat(400);
    const shortened = assemble({ history: [{ role: 'user', content }] }).history[0]?.content ?? '';

    assert.ok(shortened.endsWith('word…'));
    assert.ok(!shortened.includes('wor…'));

  });

  it('keeps only the most recent messages that fit the budget', () => {

    const history: Message[] = Array.from({ length: 10 }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      content: `${index} ${'z'.repeat(1_000)}`,
    }));
    const prompt = assemble({ history });

    assert.ok(prompt.history.length < history.length);
    assert.ok(prompt.history.at(-1)?.content.startsWith('9 '));

  });

  it('never starts the history with an assistant message', () => {

    const prompt = assemble({
      history: [
        { role: 'assistant', content: 'Hello!' },
        { role: 'user', content: 'Who directed Inception?' },
        { role: 'assistant', content: 'Christopher Nolan.' },
      ],
    });

    assert.equal(prompt.history[0]?.role, 'user');
    assert.equal(prompt.history.length, 2);

  });

});

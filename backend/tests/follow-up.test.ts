import { afterEach, describe, expect, it, vi } from 'vitest';
import { PipelineTrace } from '@/logger';
import { MovieFactsRepository, MovieMatchRepository } from '@/repositories/catalog';
import { ConversationService } from '@/services/chat/conversation/conversation.service.js';
import { LLMGenerationEngine, parseRetrieveRequest } from '@/services/chat/generation';
import { RetrievalService } from '@/services/chat/retrieval/retrieval.service.js';

const inception = { movieId: 'inception', title: 'Inception', year: 2010, typo: false };
const evidence = (matched: (typeof inception)[]) => ({
  chunks: [],
  matched,
  topSimilarity: 0.5,
  relevant: true,
  candidates: 0,
});
const reply = (response: string) => ({
  response,
  model: 'test',
  provider: 'test',
  inputTokens: 1,
  outputTokens: 1,
  generationTimeMs: 1,
  finishReason: 'stop' as const,
});

afterEach(() => vi.restoreAllMocks());

describe('parseRetrieveRequest', () => {
  it('reads the movie and optional year the model asked for', () => {
    expect(parseRetrieveRequest('<retrieve movie="Inception" year="2010"/>')).toEqual({
      movie: 'Inception',
      year: 2010,
    });
    expect(parseRetrieveRequest('<retrieve movie="Dune"/>')).toEqual({
      movie: 'Dune',
      year: null,
    });
    expect(parseRetrieveRequest('Nolan directed it [1].')).toBeNull();
    expect(parseRetrieveRequest('<retrieve year="2010"/>')).toBeNull();
  });
});

describe('model-decided follow-ups', () => {
  it('retrieves the movie the model asks for and answers again', async () => {
    vi.spyOn(MovieFactsRepository, 'facts').mockResolvedValue([]);
    vi.spyOn(MovieFactsRepository, 'related').mockResolvedValue([]);
    vi.spyOn(MovieMatchRepository, 'byTitle').mockResolvedValue(inception);
    const retrieve = vi
      .spyOn(RetrievalService, 'retrieve')
      .mockResolvedValueOnce(evidence([]))
      .mockResolvedValueOnce(evidence([inception]));
    vi.spyOn(LLMGenerationEngine, 'generate')
      .mockResolvedValueOnce(reply('<retrieve movie="Inception" year="2010"/>'))
      .mockResolvedValueOnce(reply('Inception was directed by Christopher Nolan.'));
    const stage = vi.spyOn(PipelineTrace, 'stage');

    const result = await ConversationService.runTurn({
      query: 'Who directed it?',
      history: [
        { role: 'user', content: 'Tell me about Inception' },
        { role: 'assistant', content: 'Inception is a 2010 film.' },
      ],
    });

    expect(retrieve).toHaveBeenLastCalledWith(
      'Who directed it?',
      expect.stringContaining('Inception'),
      [inception],
    );
    expect(result.answer).toBe('Inception was directed by Christopher Nolan.');
    expect(stage.mock.calls.map(([name]) => name)).toContain('RETRIEVAL_REQUESTED');
  });

  it('does not ask again when the requested movie was already retrieved', async () => {
    vi.spyOn(MovieFactsRepository, 'facts').mockResolvedValue([]);
    vi.spyOn(MovieFactsRepository, 'related').mockResolvedValue([]);
    vi.spyOn(MovieMatchRepository, 'byTitle').mockResolvedValue(inception);
    const retrieve = vi
      .spyOn(RetrievalService, 'retrieve')
      .mockResolvedValue(evidence([inception]));
    const generate = vi
      .spyOn(LLMGenerationEngine, 'generate')
      .mockResolvedValue(reply('<retrieve movie="Inception"/>'));

    const result = await ConversationService.runTurn({
      query: 'Who directed Inception?',
      history: [],
    });

    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.answer).toBe("I couldn't find that in the knowledge base.");
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LLMGateway, LlmChatRequest } from '@/interfaces/llm';
import type { RetrievedChunk } from '@/interfaces/rag';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import { VectorRepository } from '@/repositories/rag';
import { ContextAssemblyEngine } from '@/services/chat/context-assembly';
import { ConversationService } from '@/services/chat/conversation';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';
import { ResponsePostProcessingEngine } from '@/services/chat/postprocessing';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { ChatRetrievalService } from '@/services/chat/retrieval';
import { keywordRetrievalQuery } from '@/services/chat/retrieval/retrievers.js';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';

const row = (
  id: string,
  title: string,
  section: string,
  content: string,
  score: number,
  chunkIndex = 0,
): RetrievedChunk => ({
  id,
  documentId: `document-${id}`,
  movieId: `movie-${title}`,
  title,
  content,
  sourceUri: `wikipedia:${title}`,
  score,
  metadata: { section, chunkIndex },
});

const understanding = (overrides: Partial<QueryUnderstanding>): QueryUnderstanding => ({
  intent: Intent.MOVIE_FACT,
  task: 'RAG_QUESTION',
  entities: [],
  filters: {},
  ...overrides,
});

afterEach(() => vi.restoreAllMocks());

describe('retrieval evidence lineage regressions', () => {
  it('keeps direct Dark Knight actor evidence through retrieval, context, prompt, and generation input', async () => {
    const query = QueryPreprocessingService.process(
      'Who played the main character in The Dark Knight, and who directed The Dark Knight?',
    );
    const result = understanding({
      intent: Intent.ENTITY_INFO,
      task: 'METADATA_QUERY',
      entities: [
        {
          type: 'MOVIE',
          name: 'The Dark Knight',
        },
      ],
    });
    const actorEvidence = row(
      'actor-evidence',
      'The Dark Knight',
      'Cast',
      'Christian Bale as Bruce Wayne / Batman, the main character.',
      1,
      8,
    );
    vi.spyOn(VectorRepository, 'exactEntitySearch').mockResolvedValue([
      row('infobox', 'The Dark Knight', 'Infobox', 'director: Christopher Nolan', 1),
      ...Array.from({ length: 10 }, (_, index) =>
        row(
          `background-${index}`,
          'The Dark Knight',
          'Writing',
          `Background production note ${index}.`,
          1,
          index + 1,
        ),
      ),
      actorEvidence,
    ]);

    const retrieval = await ChatRetrievalService.retrieve(query, result);
    expect(retrieval.chunks.map(({ id }) => id)).toContain(actorEvidence.id);
    const context = await ContextAssemblyEngine.assemble(query, result, { retrieval });
    const prompt = PromptAssemblyEngine.assemble(query, result, context);
    expect(prompt.systemPrompt).toContain('Christian Bale as Bruce Wayne / Batman');
    expect(prompt.evidenceIds).toContain(actorEvidence.id);

    const requests: LlmChatRequest[] = [];
    const provider: LLMGateway = {
      name: 'groq',
      model: 'test',
      initialize: async () => undefined,
      chat: async (request) => {
        requests.push(request);

        return 'Christian Bale played Bruce Wayne and Batman.';
      },
      stream: async function* () {
        yield 'Christian Bale played Bruce Wayne and Batman.';
      },
    };
    await LLMGenerationEngine.generate(prompt, { providers: [provider] });
    expect(requests[0]?.messages[0]?.content).toContain(
      'Christian Bale as Bruce Wayne / Batman',
    );
  });

  it('uses structured director terms and ranks filmography metadata above background sections', async () => {
    const query = QueryPreprocessingService.process(
      'What other movies did Christopher Nolan direct?',
    );
    const result = understanding({ filters: { director: 'Christopher Nolan' } });
    expect(keywordRetrievalQuery(query, result)).toBe('Christopher Nolan director');
    vi.spyOn(LocalEmbeddingService, 'embed').mockResolvedValue([[0, 0]]);
    vi.spyOn(VectorRepository, 'semanticSearch').mockResolvedValue([
      row(
        'background',
        'Example',
        'Production design',
        'Christopher Nolan discussed a production design.',
        0.55,
      ),
    ]);
    vi.spyOn(VectorRepository, 'keywordSearch').mockResolvedValue([
      row(
        'filmography',
        'Interstellar',
        'Infobox',
        'name: Interstellar\ndirector: Christopher Nolan',
        0.6,
      ),
      row(
        'critical',
        'Example',
        'Critical response',
        'A critic compared this movie with Christopher Nolan films.',
        0.15,
      ),
    ]);
    vi.spyOn(VectorRepository, 'exactEntitySearch').mockResolvedValue([]);

    const retrieval = await ChatRetrievalService.retrieve(query, result, {
      filter: { constraints: result.filters },
    });
    expect(retrieval.chunks[0]).toMatchObject({
      id: 'filmography',
      section: 'Infobox',
    });
    expect(retrieval.chunks.findIndex(({ id }) => id === 'filmography')).toBeLessThan(
      retrieval.chunks.findIndex(({ id }) => id === 'background'),
    );
  });

  it('uses semantic and keyword retrieval for character/franchise exact-entity strategies', async () => {
    const query = QueryPreprocessingService.process(
      'Tell me about the character Wolverine in the X-Men movies.',
    );
    const result = understanding({
      intent: Intent.ENTITY_INFO,
      task: 'METADATA_QUERY',
      entities: [
        {
          type: 'CHARACTER',
          name: 'Wolverine',
        },
        { type: 'FRANCHISE', name: 'X-Men' },
      ],
    });
    vi.spyOn(LocalEmbeddingService, 'embed').mockResolvedValue([[0, 0]]);
    const semantic = vi
      .spyOn(VectorRepository, 'semanticSearch')
      .mockResolvedValue([
        row(
          'wolverine',
          'X-Men Origins: Wolverine',
          'Cast',
          'Hugh Jackman as Logan / Wolverine, a future X-Men member.',
          0.8,
        ),
      ]);
    const keyword = vi.spyOn(VectorRepository, 'keywordSearch').mockResolvedValue([]);
    const exact = vi.spyOn(VectorRepository, 'exactEntitySearch').mockResolvedValue([]);

    const retrieval = await ChatRetrievalService.retrieve(query, result);
    expect(semantic).toHaveBeenCalledOnce();
    expect(keyword).toHaveBeenCalledOnce();
    expect(exact).toHaveBeenCalledWith([], 24, expect.any(Object));
    expect(retrieval.chunks[0]?.text).toContain('Wolverine');
  });

  it('reports only retrieval evidence that was supplied to the final prompt', async () => {
    const result = understanding({
      intent: Intent.ENTITY_INFO,
      task: 'METADATA_QUERY',
      entities: [
        {
          type: 'MOVIE',
          name: 'The Dark Knight',
        },
      ],
    });
    const used = {
      id: 'used',
      movieTitle: 'The Dark Knight',
      source: 'wikipedia:dark-knight',
      score: 0.9,
      text: 'Christian Bale played Batman.',
    };
    const discarded = {
      id: 'discarded',
      movieTitle: 'The Dark Knight',
      source: 'wikipedia:dark-knight',
      score: 0.8,
      text: 'An unrelated production note.',
    };

    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(result);
    vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'EXACT_ENTITY',
      chunks: [used, discarded],
      retrievalTimeMs: 1,
      totalChunks: 2,
      confidence: 0.85,
    });
    vi.spyOn(ContextAssemblyEngine, 'assemble').mockResolvedValue({
      blocks: [
        {
          type: 'retrieval',
          source: used.source,
          priority: 90,
          content: used.text,
          evidenceId: used.id,
        },
      ],
      estimatedTokens: 12,
      totalBlocks: 1,
      processingTimeMs: 1,
    });
    vi.spyOn(PromptAssemblyEngine, 'assemble').mockReturnValue({
      template: 'METADATA_QUERY',
      systemPrompt: 'System',
      userPrompt: 'Question',
      estimatedTokens: 2,
      evidenceIds: [used.id],
    });
    vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
      response: used.text,
      model: 'test',
      provider: 'test',
      inputTokens: 1,
      outputTokens: 4,
      generationTimeMs: 1,
      finishReason: 'stop',
    });
    vi.spyOn(ResponsePostProcessingEngine, 'process').mockReturnValue({
      message: used.text,
      citations: [],
      sources: [],
      metadata: {},
    });
    const outcome = await ConversationService.runTurn({
      query: 'Who played Batman in The Dark Knight?',
      history: [],
      context: [],
    });

    expect(outcome.status).toBe('SUCCESS');
    expect(outcome.sources.map(({ id }) => id)).toEqual([used.id]);
    expect(outcome.execution?.documents.map(({ id }) => id)).toEqual([used.id]);
  });
});

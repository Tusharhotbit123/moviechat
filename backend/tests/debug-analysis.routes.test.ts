import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { debugRoutes } from '@/routes/debug';
import { ChatRetrievalService } from '@/services/chat/retrieval';
import { ContextAssemblyEngine } from '@/services/chat/context-assembly';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { ResponsePostProcessingEngine } from '@/services/chat/postprocessing';
import {
  EmotionClassificationNetwork,
  IntentClassificationNetwork,
} from '@/services/chat/query-understanding/neural-classifiers.service.js';
import { Intent } from '@/interfaces/query-understanding';

describe('query analysis debug route', () => {
  beforeEach(() => {
    vi.spyOn(IntentClassificationNetwork, 'classify').mockResolvedValue({
      label: Intent.MOVIE_FACT,
      confidence: 0.95,
      rankings: [],
    });
    vi.spyOn(EmotionClassificationNetwork, 'classify').mockResolvedValue({
      label: 'neutral',
      confidence: 0.95,
    });
  });
  it('returns only compact analysis diagnostics', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/debug', debugRoutes());

    const response = await request(app)
      .post('/api/debug/analyze')
      .send({ query: 'Recommend a good science fiction movie' })
      .expect(200);
    const data = response.body.data as Record<string, unknown>;

    expect(Object.keys(data).sort()).toEqual(
      [
        'intent',
        'emotion',
        'sentiment',
        'processingTimeMs',
        'modelsUsed',
        'intentConfidence',
        'emotionConfidence',
        'deterministicConfidence',
        'overallConfidence',
        'confidence',
      ].sort(),
    );
    expect(data.modelsUsed).toHaveLength(2);
    expect(data).not.toHaveProperty('entities');
    expect(data).not.toHaveProperty('logits');
  });

  it('validates the request body', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/debug', debugRoutes());

    await request(app).post('/api/debug/analyze').send({ query: '' }).expect(422);
  });

  it('returns compact retrieval diagnostics', async () => {
    const retrieve = vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'HYBRID',
      chunks: [],
      retrievalTimeMs: 4,
      totalChunks: 0,
      confidence: 0,
    });
    const app = express();
    app.use(express.json());
    app.use('/api/debug', debugRoutes());

    const response = await request(app)
      .post('/api/debug/retrieve')
      .send({ query: 'Tell me about Arrival' })
      .expect(200);
    const data = response.body.data as Record<string, unknown>;

    expect(Object.keys(data).sort()).toEqual(
      [
        'strategy',
        'retrieversUsed',
        'chunksFound',
        'retrievalTimeMs',
        'confidence',
      ].sort(),
    );
    expect(data).not.toHaveProperty('chunks');
    retrieve.mockRestore();
  });

  it('returns compact context diagnostics', async () => {
    const retrieve = vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'HYBRID',
      chunks: [],
      retrievalTimeMs: 2,
      totalChunks: 0,
      confidence: 0,
    });
    const assemble = vi.spyOn(ContextAssemblyEngine, 'assemble').mockResolvedValue({
      blocks: [],
      estimatedTokens: 12,
      totalBlocks: 2,
      processingTimeMs: 3,
    });
    const app = express();
    app.use(express.json());
    app.use('/api/debug', debugRoutes());

    const response = await request(app)
      .post('/api/debug/context')
      .send({ query: 'Tell me about Arrival' })
      .expect(200);
    const data = response.body.data as Record<string, unknown>;

    expect(Object.keys(data).sort()).toEqual(
      ['contextSources', 'totalBlocks', 'estimatedTokens', 'processingTimeMs'].sort(),
    );
    expect(data).not.toHaveProperty('blocks');
    assemble.mockRestore();
    retrieve.mockRestore();
  });

  it('returns compact prompt diagnostics', async () => {
    const retrieve = vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'NONE',
      chunks: [],
      retrievalTimeMs: 1,
      totalChunks: 0,
      confidence: 1,
    });
    const assemble = vi.spyOn(ContextAssemblyEngine, 'assemble').mockResolvedValue({
      blocks: [],
      estimatedTokens: 0,
      totalBlocks: 0,
      processingTimeMs: 1,
    });
    const prompt = vi.spyOn(PromptAssemblyEngine, 'debug').mockReturnValue({
      result: {
        template: 'GREETING',
        systemPrompt: 'hidden',
        userPrompt: 'hidden',
        estimatedTokens: 15,
      },
      contextChunks: 0,
      sectionsIncluded: [],
      processingTimeMs: 1,
    });
    const app = express();
    app.use(express.json());
    app.use('/api/debug', debugRoutes());

    const response = await request(app)
      .post('/api/debug/prompt')
      .send({ query: 'Hello' })
      .expect(200);
    const data = response.body.data as Record<string, unknown>;

    expect(Object.keys(data).sort()).toEqual(
      [
        'template',
        'estimatedTokens',
        'contextChunks',
        'sectionsIncluded',
        'processingTimeMs',
      ].sort(),
    );
    expect(data).not.toHaveProperty('systemPrompt');
    prompt.mockRestore();
    assemble.mockRestore();
    retrieve.mockRestore();
  });

  it('returns compact generation diagnostics', async () => {
    const generate = vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
      response: 'hidden',
      model: 'test-model',
      provider: 'groq',
      inputTokens: 10,
      outputTokens: 4,
      generationTimeMs: 2,
      finishReason: 'stop',
    });
    const app = express();
    app.use(express.json());
    app.use('/api/debug', debugRoutes());

    const response = await request(app)
      .post('/api/debug/generate')
      .send({
        template: 'GREETING',
        systemPrompt: 'Be brief.',
        userPrompt: 'Hello',
        estimatedTokens: 4,
      })
      .expect(200);
    const data = response.body.data as Record<string, unknown>;

    expect(Object.keys(data).sort()).toEqual(
      ['model', 'provider', 'generationTimeMs', 'inputTokens', 'outputTokens'].sort(),
    );
    expect(data).not.toHaveProperty('response');
    generate.mockRestore();
  });

  it('returns compact postprocessing diagnostics', async () => {
    const postprocess = vi
      .spyOn(ResponsePostProcessingEngine, 'debug')
      .mockReturnValue({
        result: { message: 'hidden', citations: [], sources: [], metadata: {} },
        responseLength: 6,
        citationsAdded: 0,
        processingTimeMs: 1,
      });
    const app = express();
    app.use(express.json());
    app.use('/api/debug', debugRoutes());

    const response = await request(app)
      .post('/api/debug/postprocess')
      .send({
        generation: {
          response: 'Answer',
          model: 'test-model',
          provider: 'groq',
          inputTokens: 10,
          outputTokens: 2,
          generationTimeMs: 3,
          finishReason: 'stop',
        },
      })
      .expect(200);
    const data = response.body.data as Record<string, unknown>;

    expect(Object.keys(data).sort()).toEqual(
      ['responseLength', 'citationsAdded', 'processingTimeMs'].sort(),
    );
    expect(data).not.toHaveProperty('message');
    postprocess.mockRestore();
  });
});

import { describe, expect, it } from 'vitest';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { QueryAnalysisEngine } from '@/services/chat/query-understanding';
import { EmotionClassificationNetwork } from '@/services/chat/query-understanding/neural-classifiers.service.js';

const emotionalInputs = [
  ['I am so happy to watch something fun!', 'joy'],
  ['I feel sad and need a comforting movie.', 'sadness'],
  ['I am furious that the ending was spoiled.', 'anger'],
  ['Horror movies make me genuinely anxious.', 'fear'],
  ['That twist completely surprised me!', 'surprise'],
  ['That scene was disgusting.', 'disgust'],
  ['Recommend a science fiction film.', 'neutral'],
] as const;

describe('production emotion classification', () => {
  it.each(emotionalInputs)(
    'classifies %s as %s with the local ONNX model',
    async (input, expected) => {
      const result = await EmotionClassificationNetwork.classify(input);

      expect(result.label).toBe(expected);
      expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    },
    15_000,
  );

  it('propagates emotion and confidence from analysis into prompt guidance', async () => {
    const canonical = QueryPreprocessingService.process(
      'I feel sad and need a comforting movie.',
    );
    const analysis = await QueryAnalysisEngine.analyze(canonical, {
      classifyIntent: async () => ({ label: 'RECOMMENDATION', confidence: 0.98 }),
      classifyEmotion: async () => ({ label: 'sadness', confidence: 0.93 }),
    });
    const prompt = PromptAssemblyEngine.assemble(canonical, analysis, {
      blocks: [],
      estimatedTokens: 0,
      totalBlocks: 0,
      processingTimeMs: 0,
    });

    expect(analysis.emotion).toBe('sadness');
    expect(analysis.emotionConfidence).toBe(0.93);
    expect(prompt.systemPrompt).toContain('subdued; be gentle and avoid flippancy');
    expect(prompt.systemPrompt).toContain('Never diagnose the user');
  });

  it('uses neutral prompt guidance for low-confidence classifications', async () => {
    const canonical = QueryPreprocessingService.process('Maybe suggest something.');
    const analysis = await QueryAnalysisEngine.analyze(canonical, {
      classifyIntent: async () => ({ label: 'RECOMMENDATION', confidence: 0.98 }),
      classifyEmotion: async () => ({ label: 'fear', confidence: 0.3 }),
    });
    const prompt = PromptAssemblyEngine.assemble(canonical, analysis, {
      blocks: [],
      estimatedTokens: 0,
      totalBlocks: 0,
      processingTimeMs: 0,
    });

    expect(prompt.systemPrompt).toContain('neutral; keep the response calm and direct');
    expect(prompt.systemPrompt).not.toContain('uneasy; be reassuring');
  });
});

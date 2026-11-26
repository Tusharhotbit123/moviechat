import { describe, expect, it } from 'vitest';
import type { GenerationResult } from '@/interfaces/generation';
import {
  MarkdownValidator,
  ResponsePostProcessingEngine,
} from '@/services/chat/postprocessing';

const generation: GenerationResult = {
  response:
    'Answer from evidence.\n\nAnswer from evidence.\n\n<script>alert(1)</script>\n```text\nexample',
  model: 'test-model',
  provider: 'groq',
  inputTokens: 20,
  outputTokens: 10,
  generationTimeMs: 4,
  finishReason: 'stop',
};

describe('Response Post Processing Engine', () => {
  it('cleans duplicates, validates Markdown, and filters unsafe markup', () => {
    const result = ResponsePostProcessingEngine.process({
      generation,
    });

    expect(result.message.match(/Answer from evidence/gu)).toHaveLength(1);
    expect(result.message).not.toContain('<script>');
    expect(result.message.endsWith('```')).toBe(true);
    expect(result.metadata).toMatchObject({
      model: 'test-model',
      provider: 'groq',
      finishReason: 'stop',
    });
  });

  it('leaves valid fenced Markdown unchanged', () => {
    expect(MarkdownValidator.normalize('```text\nvalue\n```')).toBe(
      '```text\nvalue\n```',
    );
  });
});

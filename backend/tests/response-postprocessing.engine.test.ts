import { describe, expect, it, vi } from 'vitest';
import type { GenerationResult } from '@/interfaces/generation';
import {
  CitationFormatter,
  MarkdownValidator,
  ResponsePostProcessingEngine,
} from '@/services/chat/postprocessing';

const generation: GenerationResult = {
  response:
    'Answer from evidence [[source:chunk-1]].\n\nAnswer from evidence [[source:chunk-1]].\n\n<script>alert(1)</script>\n```text\nexample',
  model: 'test-model',
  provider: 'groq',
  inputTokens: 20,
  outputTokens: 10,
  generationTimeMs: 4,
  finishReason: 'stop',
};

describe('Response Post Processing Engine', () => {
  it('cleans duplicates, validates Markdown, filters unsafe markup, and formats citations', () => {
    const result = ResponsePostProcessingEngine.process({
      generation,
      sources: [{ id: 'chunk-1', source: 'wikipedia', section: 'plot' }],
    });

    expect(result.message.match(/Answer from evidence/gu)).toHaveLength(1);
    expect(result.message).not.toContain('<script>');
    expect(result.message).toContain('[^1]');
    expect(result.message.endsWith('```')).toBe(true);
    expect(result.citations).toEqual(['chunk-1']);
    expect(result.sources).toEqual([
      { id: 'chunk-1', source: 'wikipedia', section: 'plot' },
    ]);
    expect(result.metadata).toMatchObject({
      model: 'test-model',
      provider: 'groq',
      finishReason: 'stop',
    });
  });

  it('supports injected safety filters', () => {
    const apply = vi.fn((response: string) => response.replace('secret', '[redacted]'));
    const result = ResponsePostProcessingEngine.process(
      { generation: { ...generation, response: 'A secret value.' } },
      { safetyFilters: [{ name: 'custom', apply }] },
    );

    expect(apply).toHaveBeenCalledOnce();
    expect(result.message).toBe('A [redacted] value.');
  });

  it('does not emit citations for unknown sources', () => {
    const formatted = CitationFormatter.format(
      'Unsupported [[source:missing]].',
      [],
      ['missing'],
    );

    expect(formatted.citations).toEqual([]);
    expect(formatted.sources).toEqual([]);
  });

  it('leaves valid fenced Markdown unchanged', () => {
    expect(MarkdownValidator.normalize('```text\nvalue\n```')).toBe(
      '```text\nvalue\n```',
    );
  });
});

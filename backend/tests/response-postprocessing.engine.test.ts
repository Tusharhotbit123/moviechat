import { describe, expect, it } from 'vitest';
import type { GenerationResult } from '@/interfaces/generation';
import {
  CitationNormalizer,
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

describe('CitationNormalizer', () => {
  it('maps citation variants onto prompt labels and strips echoed prompt tags', () => {
    expect(
      CitationNormalizer.apply('Nolan directed it [S1]. It made money [Source 2].'),
    ).toBe('Nolan directed it [1]. It made money [2].');
    expect(CitationNormalizer.apply('Three Oscars【4】 and a sequel【F1†L2-L5】.')).toBe(
      'Three Oscars[4] and a sequel[F1].',
    );
    expect(CitationNormalizer.apply('Both films [1, 2] and facts [F1; 3].')).toBe(
      'Both films [1][2] and facts [F1][3].',
    );
    expect(CitationNormalizer.apply('Filmed in Tokyo [F1][2].\n</facts>')).toBe(
      'Filmed in Tokyo [F1][2].',
    );
    expect(CitationNormalizer.apply('A [director’s cut] exists.')).toBe(
      'A [director’s cut] exists.',
    );
    expect(CitationNormalizer.apply('Adam McKay directed it [1].\n</db>')).toBe(
      'Adam McKay directed it [1].',
    );
    expect(
      CitationNormalizer.apply('Dune (1984) was directed by David Lynch [1].\n</answer>'),
    ).toBe('Dune (1984) was directed by David Lynch [1].');
    expect(CitationNormalizer.apply('<answer>Hi there!</answer>')).toBe('Hi there!');
    expect(
      CitationNormalizer.apply('Adam McKay directed it [1].\n</invoke>\n</message>'),
    ).toBe('Adam McKay directed it [1].');
    expect(CitationNormalizer.apply('A rating of 4 < 5 [1].')).toBe(
      'A rating of 4 < 5 [1].',
    );
  });
});

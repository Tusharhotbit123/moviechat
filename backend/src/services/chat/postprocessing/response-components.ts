import type { ResponseSafetyFilter } from '@/services/chat/postprocessing/response-postprocessing.interface.js';

const normalizeLine = (line: string): string => line.replace(/[ \t]+$/u, '');
const removeControlCharacters = (value: string): string =>
  [...value]
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;

      return code === 9 || code === 10 || (code >= 32 && code !== 127);
    })
    .join('');

export class ResponseCleaner {
  static clean(response: string): string {
    const normalized = removeControlCharacters(
      response.normalize('NFKC').replace(/\r\n?/gu, '\n'),
    )
      .split('\n')
      .map(normalizeLine)
      .join('\n')
      .trim();
    const paragraphs = normalized.split(/\n{2,}/u);

    return paragraphs
      .filter(
        (paragraph, index) =>
          index === 0 ||
          paragraph.toLocaleLowerCase() !== paragraphs[index - 1]?.toLocaleLowerCase(),
      )
      .join('\n\n');
  }
}

export class MarkdownValidator {
  static normalize(response: string): string {
    const fences = response.match(/```/gu)?.length ?? 0;

    return fences % 2 === 0 ? response : `${response}\n\`\`\``;
  }
}

export const UnsafeMarkupFilter: ResponseSafetyFilter = Object.freeze({
  name: 'unsafe-markup',
  apply: (response: string) =>
    response
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, '')
      .replace(/\]\(\s*javascript:[^)]+\)/giu, '](about:blank)'),
});

/**
 * Renumbers the answer's references ([2], [F1]…) as [1], [2]… in the order
 * they are first cited, and returns only the cited references, so the
 * numbers in the text match the sources list the user sees.
 */
export class CitationMapper {
  static apply<T extends Readonly<{ ref: string }>>(
    answer: string,
    references: readonly T[],
  ): Readonly<{ message: string; cited: readonly T[] }> {
    const byRef = new Map(references.map((reference) => [reference.ref, reference]));
    const order: string[] = [];
    const message = answer
      .replace(/\[(F?\d+)\]/gu, (marker, ref: string) => {
        if (!byRef.has(ref)) return '';
        if (!order.includes(ref)) order.push(ref);

        return `[${order.indexOf(ref) + 1}]`;
      })
      // "[1], [2]" → "[1][2]"; "[1][1]" after two references map to one source.
      .replace(/(\[\d+\])\s*,\s*(?=\[\d+\])/gu, '$1')
      .replace(/(\[\d+\])(?:\s*\1)+/gu, '$1')
      .replace(/[ \t]+([.,;:!?])/gu, '$1');

    return { message, cited: order.flatMap((ref) => byRef.get(ref) ?? []) };
  }
}

/**
 * Puts the model's citations into the prompt's label format before grounding:
 * "[S1]" / "[Source 1]" → "[1]", "[1, 2]" / "[F1; 3]" → "[1][2]" / "[F1][3]",
 * gpt-oss's own "【4】" / "【4†L1-L3】" → "[4]", and removes any tag the model echoes or invents ("</facts>", "</answer>",
 * "</invoke>").
 */
export class CitationNormalizer {
  static apply(reply: string): string {
    return (
      reply
        // Any lone tag the model echoes or invents (</facts>, </answer>, </invoke>, <retrieve …/>).
        .replace(/<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/giu, '')
        // gpt-oss cites in its native lenticular brackets, sometimes with a "†line" suffix.
        .replace(/【([^】†\n]{1,40})(?:†[^】\n]*)?】/gu, '[$1]')
        .replace(/\[([^\]\n]{1,40})\]/gu, (marker, inside: string) => {
          const labels = inside
            .split(/\s*[,;]\s*|\s+and\s+/u)
            .map((label) => label.trim().replace(/^(?:s|source)\s*(?=\d)/iu, ''));

          return labels.every((label) => /^F?\d+$/u.test(label))
            ? labels.map((label) => `[${label}]`).join('')
            : marker;
        })
        .trim()
    );
  }
}

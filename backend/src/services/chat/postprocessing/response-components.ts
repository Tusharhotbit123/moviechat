import type {
  ResponseSafetyFilter,
  ResponseSource,
} from '@/interfaces/postprocessing';

const normalizeLine = (line: string): string => line.replace(/[ \t]+$/u, '');
const removeControlCharacters = (value: string): string =>
  [...value]
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;

      return code === 9 || code === 10 || code >= 32 && code !== 127;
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
          index === 0
          || paragraph.toLocaleLowerCase()
            !== paragraphs[index - 1]?.toLocaleLowerCase(),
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

export class CitationFormatter {
  static format(
    response: string,
    sources: readonly ResponseSource[],
    requestedIds: readonly string[],
  ): Readonly<{
    message: string;
    citations: readonly string[];
    sources: readonly ResponseSource[];
  }> {
    const sourceMap = new Map(sources.map((source) => [source.id, source]));
    const inlineIds: string[] = [];
    const replaced = response.replace(
      /\[\[?source:([A-Za-z0-9._:-]+)\]?\]/gu,
      (marker, id: string) => {
        if (!sourceMap.has(id)) return marker;
        if (!inlineIds.includes(id)) inlineIds.push(id);

        return `[^${inlineIds.indexOf(id) + 1}]`;
      },
    );
    const citations = [...new Set([...inlineIds, ...requestedIds])]
      .filter((id) => sourceMap.has(id));

    return Object.freeze({
      message: replaced,
      citations: Object.freeze(citations),
      sources: Object.freeze(
        citations.map((id) => sourceMap.get(id)).filter(
          (source): source is ResponseSource => source !== undefined,
        ),
      ),
    });
  }
}

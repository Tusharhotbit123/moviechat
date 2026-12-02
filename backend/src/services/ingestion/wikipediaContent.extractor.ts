import { ChunkGenerator } from './chunkGenerator.service.js';
import type { ExtractedSection } from './types.js';

export class WikipediaContentExtractor {

  private static readonly entities: Record<string, string> = {
    amp: '&',
    quot: '"',
    apos: '\'',
    lt: '<',
    gt: '>',
    nbsp: ' ',
  };

  static extractInfobox(rawWikitext: string): Record<string, string> {

    const wikitext = rawWikitext
      .replace(/<!--[\s\S]*?-->/gu, ' ')
      .replace(/<ref\b[^>]*\/\s*>|<ref\b[^>]*>[\s\S]*?<\/ref>/giu, ' ');
    const start = wikitext.search(/\{\{\s*infobox film\b/i);
    if (start < 0) return {};
    let depth = 0;
    let end = -1;
    for (let i = start; i < wikitext.length - 1; i++) {

      const pair = wikitext.slice(i, i + 2);
      if (pair === '{{') {

        depth++;
        i++;

      } else if (pair === '}}') {

        depth--;
        i++;
        if (depth === 0) {

          end = i + 1;
          break;

        }

      }

    }
    if (end < 0) return {};
    const parts: string[] = [];
    let current = '';
    depth = 0;
    for (const char of wikitext.slice(start + 2, end - 2)) {

      if (char === '{' || char === '[') depth++;
      if (char === '}' || char === ']') depth--;
      if (char === '|' && depth === 0) {

        parts.push(current);
        current = '';

      } else current += char;

    }
    parts.push(current);

    return Object.fromEntries(
      parts.slice(1).flatMap((part) => {

        const separator = part.indexOf('=');
        if (separator < 1) return [];
        const key = part.slice(0, separator).trim().toLowerCase().replace(/\s+/g, '_');
        const value = WikipediaContentExtractor.cleanWiki(part.slice(separator + 1));

        return key && value ? [[key, value]] : [];

      }),
    );

  }

  static extractSections(html: string): ExtractedSection[] {

    const heading = /<(h[2-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
    const matches = [...html.matchAll(heading)];
    const sections: ExtractedSection[] = [];
    const leadEnd = matches[0]?.index ?? html.length;
    const lead = WikipediaContentExtractor.plainText(html.slice(0, leadEnd));
    if (lead) sections.push({ name: 'Lead', content: lead, order: 0 });
    for (const [index, match] of matches.entries()) {

      const name = WikipediaContentExtractor.plainText(match[2] ?? '')
        .replace(/\[edit\]$/i, '')
        .trim();
      const start = (match.index ?? 0) + match[0].length;
      const end = matches[index + 1]?.index ?? html.length;
      const content = WikipediaContentExtractor.plainText(html.slice(start, end));
      if (name && content && !ChunkGenerator.excludedSections.test(name))
        sections.push({ name, content, order: index + 1 });

    }

    return sections;

  }

  private static plainText(value: string): string {

    return value
      .replace(/<div\b[^>]*class="[^"]*\b(?:hatnote|navbox|shortdescription)\b[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ')
      .replace(/<(script|style|table|figure|sup)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>|<\/li>|<\/div>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&(#x?[\da-f]+|[a-z]+);/gi, (_match, code: string) => {

        if (code[0] === '#') {

          const hex = code[1]?.toLowerCase() === 'x';

          return String.fromCodePoint(Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10));

        }

        return WikipediaContentExtractor.entities[code.toLowerCase()] ?? ' ';

      })
      .replace(/\[[\d\s,]+\]/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  }

  private static cleanWiki(value: string): string {

    let text = value
      .replace(/<!--[^]*?-->/g, ' ')
      .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>|<ref\b[^>]*\/\s*>/gi, ' ')
      .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
      .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
      .replace(/'{2,5}/g, '');
    // Innermost templates first, until none are left: a list inside a list, or a date inside a list, expands cleanly
    // instead of leaving "{{Plainlist|" or "}}" behind.
    for (let previous = ''; previous !== text;) {

      previous = text;
      text = text.replace(/\{\{([^{}]*)\}\}/gu, (_match, body: string) => WikipediaContentExtractor.expandTemplate(body));

    }
    const cleaned = WikipediaContentExtractor.plainText(text.replace(/[{}]{2,}/gu, ' ').replace(/^[ \t]*[*#:;]+[ \t]*/gmu, ''));

    return cleaned;

  }

  /**
   * What an infobox template stands for in plain text: list templates become one item per line, date templates an ISO
   * date (the first one given), text wrappers their text; anything else (citations, flags, maintenance tags) is dropped.
   */
  private static expandTemplate(body: string): string {

    const [rawName = '', ...params] = body.split('|');
    const name = rawName.trim().toLowerCase().replace(/[\s_]+/gu, ' ');
    const positional = params.filter((param) => !/^\s*[\w ]+\s*=/u.test(param)).map((param) => param.trim());
    const dateParts = positional.slice(0, 3).map(Number);
    const [year, month, day] = dateParts;
    const isDate = /^(?:film date|start date|release date|dts|date)$/u.test(name) && year && year > 1800;
    const pad = (part?: number) => String(part && part > 0 ? part : 1).padStart(2, '0');
    const lists = /^(?:plain ?list|flat ?list|hlist|ubl|unbulleted list|bulleted list|collapsible list|cslist|br separated entries)$/u;
    const wrappers = /^(?:nowrap|small|nobold|noitalic|smaller|larger|resize|abbr|sortname)$/u;
    const expanded = isDate
      ? `${year}-${pad(month)}-${pad(day)}`
      : lists.test(name)
        ? positional.join('\n')
        : wrappers.test(name)
          ? (name === 'sortname' ? positional.slice(0, 2).join(' ') : positional[0] ?? '')
          : name === 'lang'
            ? positional[1] ?? ''
            : name === 'nbsp' ? ' ' : name === 'ndash' ? '–' : ' ';

    return expanded;

  }

}

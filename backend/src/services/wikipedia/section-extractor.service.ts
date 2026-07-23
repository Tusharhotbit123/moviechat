import type { ExtractedSection } from './types.js';
import { plainText } from './text-utils.js';

const excluded = /^(references|external links|see also|notes|bibliography|further reading|sources)$/i;

export class SectionExtractor {
  static extract(html: string): ExtractedSection[] {
    const heading = /<(h[2-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
    const matches = [...html.matchAll(heading)];
    const sections: ExtractedSection[] = [];
    const leadEnd = matches[0]?.index ?? html.length;
    const lead = plainText(html.slice(0, leadEnd));
    if (lead) sections.push({ name: 'Lead', content: lead, order: 0 });
    for (const [index, match] of matches.entries()) {
      const name = plainText(match[2] ?? '').replace(/\[edit\]$/i, '').trim();
      const start = (match.index ?? 0) + match[0].length;
      const end = matches[index + 1]?.index ?? html.length;
      const content = plainText(html.slice(start, end));
      if (name && content && !excluded.test(name)) sections.push({ name, content, order: index + 1 });
    }

    return sections;
  }
}

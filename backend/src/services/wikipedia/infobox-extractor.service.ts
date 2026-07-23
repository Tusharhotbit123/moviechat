import { cleanWiki } from './text-utils.js';

export class InfoboxExtractor {
  static extract(wikitext: string): Record<string, string> {
    const start = wikitext.search(/\{\{\s*infobox film\b/i);
    if (start < 0) return {};
    let depth = 0;
    let end = -1;
    for (let i = start; i < wikitext.length - 1; i++) {
      const pair = wikitext.slice(i, i + 2);
      if (pair === '{{') { depth++; i++; }
      else if (pair === '}}') { depth--; i++; if (depth === 0) { end = i + 1; break; } }
    }
    if (end < 0) return {};
    const parts: string[] = [];
    let current = '';
    depth = 0;
    for (const char of wikitext.slice(start + 2, end - 2)) {
      if (char === '{' || char === '[') depth++;
      if (char === '}' || char === ']') depth--;
      if (char === '|' && depth === 0) { parts.push(current); current = ''; } else current += char;
    }
    parts.push(current);

    return Object.fromEntries(parts.slice(1).flatMap((part) => {
      const separator = part.indexOf('=');
      if (separator < 1) return [];
      const key = part.slice(0, separator).trim().toLowerCase().replace(/\s+/g, '_');
      const value = cleanWiki(part.slice(separator + 1));

      return key && value ? [[key, value]] : [];
    }));
  }
}

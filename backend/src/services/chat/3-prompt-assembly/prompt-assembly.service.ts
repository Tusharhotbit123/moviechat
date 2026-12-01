import type {
  PromptAssemblyResult,
  PromptMessage,
  PromptReference,
} from '@/services/chat/3-prompt-assembly/prompt-assembly.interface.js';
import type { CompactRetrievedChunk } from '@/services/chat/2-retrieval/retrieval.service.js';
import type { GraphNode } from '@/repositories/movie-metadata';
import { SYSTEM_PROMPT } from './system-prompt.js';

/** Evidence budget: room for the 8 retrieved chunks (~140 tokens each) with headroom. */
const SOURCE_TOKEN_BUDGET = 3_000;
/** History budget, kept separate so earlier turns never crowd out evidence. */
const HISTORY_TOKEN_BUDGET = 1_500;
/** A long earlier answer is cut to this length; it only needs to show what was discussed. */
const HISTORY_MESSAGE_CHARACTERS = 1_200;

export type PromptAssemblyInput = Readonly<{
  question: string;
  chunks: readonly CompactRetrievedChunk[];
  /** Catalog facts for the movies the retrieved chunks come from. */
  facts: readonly GraphNode[];
  /** Catalog movies related to those (shared director or genres): recommendation candidates. */
  related: readonly GraphNode[];
  /** Earlier messages, oldest first. */
  history: readonly PromptMessage[];
}>;

/** Keeps reference text from closing or opening the prompt's own tags. */
const safe = (text: string): string =>
  text.replace(/<\/?\s*(?:facts|related_movies|sources|movie)\b[^>]*>/giu, '').trim();

const money = (value: number): string =>
  value >= 1e9
    ? `$${(value / 1e9).toFixed(2).replace(/\.?0+$/u, '')} billion`
    : `$${(value / 1e6).toFixed(1).replace(/\.0$/u, '')} million`;

/** One catalog movie as a single line of verified fields. */
/** Rough token count (~4 characters per token), good enough for budgeting prompts. */
export const estimateTokens = (value: string): number => (value ? Math.ceil(value.length / 4) : 0);

export const factLine = (node: GraphNode): string =>
  [
    `${node.name}${node.year ? ` (${node.year})` : ''}`,
    node.releaseDate ? `released ${node.releaseDate}` : null,
    node.directors?.length ? `directed by ${node.directors.map(({ name }) => name).join(', ')}` : null,
    node.cast?.length ? `cast: ${node.cast.map(({ name }) => name).join(', ')}` : null,
    node.writers?.length ? `written by ${node.writers.map(({ name }) => name).join(', ')}` : null,
    node.producers?.length ? `produced by ${node.producers.map(({ name }) => name).join(', ')}` : null,
    node.composers?.length ? `music by ${node.composers.map(({ name }) => name).join(', ')}` : null,
    node.cinematographers?.length
      ? `cinematography by ${node.cinematographers.map(({ name }) => name).join(', ')}`
      : null,
    node.editors?.length ? `edited by ${node.editors.map(({ name }) => name).join(', ')}` : null,
    node.runtimeMinutes ? `runtime ${node.runtimeMinutes} minutes` : null,
    node.genres?.length ? `genres: ${node.genres.map(({ name }) => name).join(', ')}` : null,
    node.language ? `language: ${node.language}` : null,
    node.country ? `country: ${node.country}` : null,
    node.budget ? `budget ${money(node.budget)}` : null,
    node.boxOffice ? `box office ${money(node.boxOffice)}` : null,
  ]
    .filter(Boolean)
    .join('; ');

const chunkYear = (chunk: CompactRetrievedChunk): string | undefined => {

  const year = chunk.metadata?.movieYear;

  return typeof year === 'number' && year > 0 ? String(year) : undefined;

};

/** The most recent messages that fit the history budget, oldest first. */
const recentHistory = (history: readonly PromptMessage[]): PromptMessage[] => {

  const kept: PromptMessage[] = [];
  let used = 0;
  for (const message of [...history].reverse()) {

    const content
      = message.content.length > HISTORY_MESSAGE_CHARACTERS
        ? `${message.content.slice(0, HISTORY_MESSAGE_CHARACTERS)}…`
        : message.content;
    const tokens = estimateTokens(content);
    if (used + tokens > HISTORY_TOKEN_BUDGET) break;
    kept.unshift({ role: message.role, content });
    used += tokens;

  }
  // A chat must not start with an assistant turn.
  while (kept[0]?.role === 'assistant') kept.shift();

  return kept;

};

export class PromptAssemblyEngine {

  static assemble(input: PromptAssemblyInput): PromptAssemblyResult {

    const references: PromptReference[] = [];
    const factBlock = (list: readonly GraphNode[]) =>
      list.map((facts) => {

        const ref = `F${references.filter(({ kind }) => kind === 'fact').length + 1}`;
        const text = factLine(facts);
        references.push({
          ref,
          kind: 'fact',
          id: facts.id.slice('movie:'.length),
          movieTitle: facts.name,
          sourceUri: facts.wikipediaUrl ?? '',
          text,
        });

        return `[${ref}] ${safe(text)}`;

      });
    const facts = factBlock(input.facts);
    const related = factBlock(input.related);

    // Chunks keep their retrieval order but are grouped by movie, within budget.
    type Group = { year: string | undefined; lines: string[] };
    const groups = new Map<string, Group>();
    let used = 0;
    for (const chunk of input.chunks) {

      const tokens = estimateTokens(chunk.text);
      if (used + tokens > SOURCE_TOKEN_BUDGET) continue;
      used += tokens;
      const ref = String(references.filter(({ kind }) => kind === 'chunk').length + 1);
      const movieTitle = chunk.movieTitle ?? chunk.source;
      references.push({
        ref,
        kind: 'chunk',
        id: chunk.id,
        movieTitle,
        ...(chunk.section ? { section: chunk.section } : {}),
        sourceUri: chunk.source,
        text: chunk.text,
      });
      const group: Group = groups.get(movieTitle) ?? {
        year: chunkYear(chunk),
        lines: [],
      };
      group.lines.push(`[${ref}] (${chunk.section ?? 'Article'}) ${safe(chunk.text)}`);
      groups.set(movieTitle, group);

    }

    const sections = [
      facts.length ? `<facts>\n${facts.join('\n')}\n</facts>` : null,
      related.length
        ? `<related_movies>\nCatalog movies that share a director or genres with the movies above.\n${related.join('\n')}\n</related_movies>`
        : null,
      groups.size
        ? `<sources>\n${[...groups]
          .map(
            ([title, { year, lines }]) =>
              `<movie title="${title.replace(/"/gu, '\'')}"${year ? ` year="${year}"` : ''}>\n${lines.join('\n\n')}\n</movie>`,
          )
          .join('\n')}\n</sources>`
        : null,
    ].filter(Boolean);
    const userPrompt = `${
      sections.length ? sections.join('\n\n') : '<sources>none</sources>'
    }\n\nQuestion: ${input.question.trim()}`;
    const history = recentHistory(input.history);

    return Object.freeze({
      systemPrompt: SYSTEM_PROMPT,
      userPrompt,
      history: Object.freeze(history),
      references: Object.freeze(references),
      estimatedTokens:
        estimateTokens(SYSTEM_PROMPT)
        + estimateTokens(userPrompt)
        + history.reduce((sum, { content }) => sum + estimateTokens(content), 0),
    });

  }

}

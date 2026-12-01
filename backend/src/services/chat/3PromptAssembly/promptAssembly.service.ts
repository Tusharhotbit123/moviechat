import type { RetrievedChunk } from '@/services/chat/2Retrieval/retrieval.service.js';
import type { GraphNode } from '@/repositories/movieMetadata';
import { SYSTEM_PROMPT } from './systemPrompt.js';

const SOURCE_TOKEN_BUDGET = 3_000;
const HISTORY_TOKEN_BUDGET = 1_500;
const HISTORY_MESSAGE_CHARACTERS = 1_200;
const RELATED_NOTE = 'Catalog movies that share a director or genres with the movies above.';

export type Message = Readonly<{ role: 'user' | 'assistant'; content: string }>;

export type Reference = Readonly<{
  ref: string;
  kind: 'chunk' | 'fact';
  id: string;
  movieTitle: string;
  section?: string;
  sourceUri: string;
  text: string;
}>;

export type Prompt = Readonly<{
  systemPrompt: string;
  userPrompt: string;
  history: readonly Message[];
  references: readonly Reference[];
}>;

export type PromptInput = Readonly<{
  question: string;
  chunks: readonly RetrievedChunk[];
  facts: readonly GraphNode[];
  related: readonly GraphNode[];
  history: readonly Message[];
}>;

type Chunks = readonly RetrievedChunk[];
type Messages = readonly Message[];
type Links = GraphNode['cast'];
type MovieGroup = { year: number | undefined; lines: string[] };

export class PromptAssemblyEngine {

  private static estimateTokens(text: string): number {

    const tokens = Math.ceil(text.length / 4);

    return tokens;

  }

  private static wrap(tag: string, lines: string[]): string {

    const block = lines.length ? `<${tag}>\n${lines.join('\n')}\n</${tag}>` : '';

    return block;

  }

  private static factReference(node: GraphNode, index: number): Reference {

    const reference: Reference = {
      ref: `F${index + 1}`,
      kind: 'fact',
      id: node.id.slice('movie:'.length),
      movieTitle: node.name,
      sourceUri: node.wikipediaUrl ?? '',
      text: PromptAssemblyEngine.factLine(node),
    };

    return reference;

  }

  private static withinBudget(chunks: Chunks): RetrievedChunk[] {

    const shown: RetrievedChunk[] = [];
    let used = 0;
    for (const chunk of chunks) {

      const tokens = PromptAssemblyEngine.estimateTokens(chunk.text);
      if (used + tokens > SOURCE_TOKEN_BUDGET) continue;
      used += tokens;
      shown.push(chunk);

    }

    return shown;

  }

  private static chunkReference(chunk: RetrievedChunk, index: number): Reference {

    const { id, section, source, text } = chunk;
    const reference: Reference = {
      ref: String(index + 1),
      kind: 'chunk',
      id,
      movieTitle: chunk.movieTitle ?? source,
      ...(section ? { section } : {}),
      sourceUri: source,
      text,
    };

    return reference;

  }

  private static movieBlocks(chunks: Chunks, references: Reference[]): string[] {

    const groups = new Map<string, MovieGroup>();
    chunks.forEach((chunk, index) => {

      const { ref, movieTitle, section, text } = references[index]!;
      const movieYear = chunk.metadata?.movieYear;
      const year = typeof movieYear === 'number' && movieYear > 0 ? movieYear : undefined;
      const group = groups.get(movieTitle) ?? { year, lines: [] };
      group.lines.push(`[${ref}] (${section ?? 'Article'}) ${PromptAssemblyEngine.safe(text)}`);
      groups.set(movieTitle, group);

    });

    const blocks = [...groups].map(([title, { year, lines }]) => {

      const yearAttribute = year ? ` year="${year}"` : '';
      const block = `<movie title="${title.replace(/"/gu, '\'')}"${yearAttribute}>\n${lines.join('\n\n')}\n</movie>`;

      return block;

    });

    return blocks;

  }

  private static recentHistory(history: Messages): Message[] {

    const kept: Message[] = [];
    let used = 0;
    for (const { role, content } of [...history].reverse()) {

      const short = PromptAssemblyEngine.shorten(content);
      const tokens = PromptAssemblyEngine.estimateTokens(short);
      if (used + tokens > HISTORY_TOKEN_BUDGET) break;
      kept.unshift({ role, content: short });
      used += tokens;

    }

    while (kept[0]?.role === 'assistant') kept.shift();

    return kept;

  }

  private static shorten(content: string): string {

    if (content.length <= HISTORY_MESSAGE_CHARACTERS) return content;
    const cut = content.slice(0, HISTORY_MESSAGE_CHARACTERS);
    const sentenceEnd = Math.max(...['. ', '! ', '? ', '\n'].map((end) => cut.lastIndexOf(end)));
    const wordEnd = cut.lastIndexOf(' ');
    const halfway = HISTORY_MESSAGE_CHARACTERS / 2;
    const end = sentenceEnd > halfway ? sentenceEnd + 1 : wordEnd > halfway ? wordEnd : HISTORY_MESSAGE_CHARACTERS;
    const shortened = `${cut.slice(0, end).trimEnd()}…`;

    return shortened;

  }

  private static factLine(node: GraphNode): string {

    const { name, year, releaseDate, runtimeMinutes, language, country, budget, boxOffice } = node;
    const parts = [
      year ? `${name} (${year})` : name,
      releaseDate ? `released ${releaseDate}` : '',
      PromptAssemblyEngine.credit('directed by', node.directors),
      PromptAssemblyEngine.credit('cast:', node.cast),
      PromptAssemblyEngine.credit('written by', node.writers),
      PromptAssemblyEngine.credit('produced by', node.producers),
      PromptAssemblyEngine.credit('music by', node.composers),
      PromptAssemblyEngine.credit('cinematography by', node.cinematographers),
      PromptAssemblyEngine.credit('edited by', node.editors),
      runtimeMinutes ? `runtime ${runtimeMinutes} minutes` : '',
      PromptAssemblyEngine.credit('genres:', node.genres),
      language ? `language: ${language}` : '',
      country ? `country: ${country}` : '',
      budget ? `budget ${PromptAssemblyEngine.money(budget)}` : '',
      boxOffice ? `box office ${PromptAssemblyEngine.money(boxOffice)}` : '',
    ];
    const line = parts.filter(Boolean).join('; ');

    return line;

  }

  private static credit(label: string, links: Links): string {

    const names = links?.map(({ name }) => name).join(', ');
    const part = names ? `${label} ${names}` : '';

    return part;

  }

  private static money(value: number): string {

    const billions = `$${(value / 1e9).toFixed(2).replace(/\.?0+$/u, '')} billion`;
    const millions = `$${(value / 1e6).toFixed(1).replace(/\.0$/u, '')} million`;
    const amount = value >= 1e9 ? billions : millions;

    return amount;

  }

  private static safe(text: string): string {

    const cleaned = text.replace(/<\/?\s*(?:facts|related_movies|sources|movie)\b[^>]*>/giu, '').trim();

    return cleaned;

  }

  static assemble(promptInput: PromptInput): Prompt {

    // Number the citable evidence: catalog facts as F1, F2…, then the chunks that fit the budget as 1, 2…
    const { question, chunks, facts, related } = promptInput;
    const factReferences = [...facts, ...related].map((node, index) => PromptAssemblyEngine.factReference(node, index));
    const shownChunks = PromptAssemblyEngine.withinBudget(chunks);
    const chunkReferences = shownChunks.map((chunk, index) => PromptAssemblyEngine.chunkReference(chunk, index));
    const references = [...factReferences, ...chunkReferences];

    // Write the evidence as tagged sections: <facts>, <related_movies> and <sources>.
    const factLines = factReferences.map(({ ref, text }) => `[${ref}] ${PromptAssemblyEngine.safe(text)}`);
    const relatedLines = factLines.slice(facts.length);
    const evidenceSections = [
      PromptAssemblyEngine.wrap('facts', factLines.slice(0, facts.length)),
      PromptAssemblyEngine.wrap('related_movies', relatedLines.length ? [RELATED_NOTE, ...relatedLines] : []),
      PromptAssemblyEngine.wrap('sources', PromptAssemblyEngine.movieBlocks(shownChunks, chunkReferences)),
    ].filter(Boolean);
    const evidence = evidenceSections.join('\n\n') || '<sources>none</sources>';

    // Build the messages: the evidence and question as the user message, plus the recent history.
    const userPrompt = `${evidence}\n\nQuestion: ${question.trim()}`;
    const history = PromptAssemblyEngine.recentHistory(promptInput.history);

    // Return the prompt with the references that grounding and citation mapping check against.
    const prompt: Prompt = { systemPrompt: SYSTEM_PROMPT, userPrompt, history, references };

    return prompt;

  }

}

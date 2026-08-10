import type { ContextBlock, ContextSource } from '@/interfaces/context';

export class ContextSourceRegistry {

  
  static list(sources: readonly ContextSource[]): readonly ContextSource[] {
    const names = new Set<string>();

    return sources.filter((source) => {
      if (names.has(source.name)) return false;
      names.add(source.name);

      return true;
    });
  }
}

const fingerprint = (content: string): string =>
  content.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();

export class ContextDeduplicator {
  static deduplicate(blocks: readonly ContextBlock[]): readonly ContextBlock[] {
    const seen = new Set<string>();

    return blocks.filter((block) => {
      const key = fingerprint(block.content);
      if (!key || seen.has(key)) return false;
      seen.add(key);

      return true;
    });
  }
}

export class ContextRanker {
  static rank(blocks: readonly ContextBlock[]): readonly ContextBlock[] {
    return blocks
      .map((block, index) => ({ block, index }))
      .sort(
        (left, right) =>
          right.block.priority - left.block.priority || left.index - right.index,
      )
      .map(({ block }) => block);
  }
}

export class TokenEstimator {
  static estimateText(value: string): number {
    if (!value) return 0;

    return Math.ceil(value.length / 4);
  }

  static estimateBlocks(blocks: readonly ContextBlock[]): number {
    return blocks.reduce(
      (total, block) =>
        total
        + TokenEstimator.estimateText(block.content)
        + TokenEstimator.estimateText(block.source)
        + 4,
      0,
    );
  }
}

export class ContextCompressor {
  static fit(
    blocks: readonly ContextBlock[],
    maximumTokens: number,
  ): readonly ContextBlock[] {
    const selected: ContextBlock[] = [];
    let usedTokens = 0;

    for (const block of blocks) {
      const blockTokens = TokenEstimator.estimateBlocks([block]);
      if (usedTokens + blockTokens > maximumTokens) continue;
      selected.push(block);
      usedTokens += blockTokens;
    }

    return selected;
  }
}

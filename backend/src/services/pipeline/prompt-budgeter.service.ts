import type { ChatMessage } from '@/interfaces/chat';
import type { EvidenceItem } from '@/interfaces/evidence';
import type { PromptBudget } from '@/interfaces/pipeline';

const estimate = (value: string): number => Math.ceil(value.length / 4);
const normalized = (value: string): string =>
  value.toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

export class PromptBudgeter {
  static budget(input: {
    model: string;
    messages: ChatMessage[];
    evidence: EvidenceItem[];
    maxInputTokens?: number;
    reservedCompletionTokens?: number;
    maxEvidenceItems?: number;
    maxSections?: number;
  }): PromptBudget {
    const maxInputTokens = input.maxInputTokens ?? 6_000;
    const reservedCompletionTokens = input.reservedCompletionTokens ?? 1_200;
    const maxEvidenceItems = input.maxEvidenceItems ?? 5;
    const maxSections = input.maxSections ?? 3;
    const available = Math.max(0, maxInputTokens - reservedCompletionTokens);
    const messages = [...input.messages];
    let fixedTokens = messages.reduce((sum, message) =>
      sum + estimate(message.content) + 8, 0);
    while (fixedTokens > available && messages.length > 2) {
      messages.splice(1, 1);
      fixedTokens = messages.reduce((sum, message) =>
        sum + estimate(message.content) + 8, 0);
    }
    let total = fixedTokens;
    const evidence: EvidenceItem[] = [];
    const excludedEvidence: PromptBudget['excludedEvidence'] = [];
    const sections = new Set<string>();
    const seen = new Set<string>();
    const originalEstimatedTokens = fixedTokens + input.evidence.reduce(
      (sum, item) => sum + estimate(item.text) + 24,
      0,
    );
    for (const item of input.evidence) {
      const key = normalized(item.text);
      if (seen.has(key)) {
        excludedEvidence.push({
          chunkId: item.provenance.chunkId,
          reason: 'DUPLICATE',
        });
        continue;
      }

      if (evidence.length >= maxEvidenceItems) {
        excludedEvidence.push({
          chunkId: item.provenance.chunkId,
          reason: 'ITEM_BUDGET',
        });
        continue;
      }
      const section = item.section?.toLocaleLowerCase() ?? 'unknown';
      if (!sections.has(section) && sections.size >= maxSections) {
        excludedEvidence.push({
          chunkId: item.provenance.chunkId,
          reason: 'SECTION_BUDGET',
        });
        continue;
      }
      const tokens = estimate(item.text) + 24;
      if (total + tokens > available) {
        excludedEvidence.push({
          chunkId: item.provenance.chunkId,
          reason: 'TOKEN_BUDGET',
        });
        continue;
      }
      seen.add(key);
      sections.add(section);
      evidence.push(item);
      total += tokens;
    }

    return {
      model: input.model,
      maxInputTokens,
      reservedCompletionTokens,
      estimatedTokens: total,
      evidence,
      excludedEvidence,
      messages,
      truncated: evidence.length !== input.evidence.length
        || messages.length !== input.messages.length,
      originalEstimatedTokens,
      promptReductionPercent: originalEstimatedTokens
        ? Math.max(0, (originalEstimatedTokens - total) / originalEstimatedTokens * 100)
        : 0,
      evidenceCountBefore: input.evidence.length,
      evidenceCountAfter: evidence.length,
    };
  }
}

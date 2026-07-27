import type { ChatMessage } from '@/interfaces/chat';
import type { EvidenceItem } from '@/interfaces/evidence';
import type { PromptBudget } from '@/interfaces/pipeline';

const estimate = (value: string): number => Math.ceil(value.length / 4);
const modelLimits: Array<{ pattern: RegExp; input: number; completion: number }> = [
  { pattern: /llama-3\.3-70b/i, input: 10_000, completion: 1_500 },
  { pattern: /llama-3\.1-8b/i, input: 10_000, completion: 1_000 },
];

const limitsFor = (model: string) =>
  modelLimits.find(({ pattern }) => pattern.test(model))
  ?? { input: 8_000, completion: 1_000 };

export class PromptBudgeter {
  static budget(input: {
    model: string;
    messages: ChatMessage[];
    evidence: EvidenceItem[];
    maxInputTokens?: number;
    reservedCompletionTokens?: number;
  }): PromptBudget {
    const modelLimit = limitsFor(input.model);
    const maxInputTokens = input.maxInputTokens ?? modelLimit.input;
    const reservedCompletionTokens = input.reservedCompletionTokens ?? modelLimit.completion;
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
    for (const item of input.evidence) {
      const tokens = estimate(item.text) + 24;
      if (total + tokens > available) continue;
      evidence.push(item);
      total += tokens;
    }

    return {
      model: input.model,
      maxInputTokens,
      reservedCompletionTokens,
      estimatedTokens: total,
      evidence,
      messages,
      truncated: evidence.length !== input.evidence.length
        || messages.length !== input.messages.length,
    };
  }
}

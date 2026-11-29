/**
 * Placeholder grounding: one fixed rule until the real algorithm is chosen.
 *
 * The answer model replies in plain text and cites the labels of the
 * information it used: [1], [2] for retrieved chunks, [F1] for catalog facts.
 * With evidence supplied, a reply that states a number or a quoted title but
 * cites none of the supplied labels is ungrounded and becomes NOT_FOUND.
 * Everything else passes, including small talk and a plain not-found reply.
 * Markers that point to no supplied label are dropped later by CitationMapper.
 */

export const NOT_FOUND = "I couldn't find that in the knowledge base.";

export type GroundingResult = Readonly<{
  answer: string;
  grounded: boolean;
  /** The rule that rejected the reply, if any. */
  rule: 'uncited-facts' | null;
}>;

const MARKER = /\[(F?\d+)\]/gu;
const FACT_LIKE = /\d|"[^"\n]{2,80}"|“[^”\n]{2,80}”|\*\*[^*\n]{2,80}\*\*/u;

export class GroundingService {
  static check(
    reply: string,
    references: readonly Readonly<{ ref: string }>[],
  ): GroundingResult {
    const known = new Set(references.map(({ ref }) => ref));
    const answer = reply.trim();
    const cites = [...answer.matchAll(MARKER)].some(([, ref]) => known.has(ref ?? ''));
    if (known.size > 0 && !cites && FACT_LIKE.test(answer))
      return { answer: NOT_FOUND, grounded: false, rule: 'uncited-facts' };

    return { answer: answer || NOT_FOUND, grounded: true, rule: null };
  }
}

/**
 * Placeholder grounding: a few fixed rules until the real algorithm is chosen.
 *
 * The answer model replies in plain text and cites the labels of the
 * information it used: [1], [2] for retrieved chunks, [F1] for catalog facts.
 *
 * Rules:
 *  1. Citation markers that point to no supplied reference are removed.
 *  2. "I couldn't find that…" followed by an answer keeps only the answer.
 *  3. With evidence supplied, a reply that cites nothing but states a number
 *     or a quoted title is treated as ungrounded and becomes NOT_FOUND.
 * Everything else passes, including small talk (no citations, no facts).
 */

export const NOT_FOUND = "I couldn't find that in the knowledge base.";

export type GroundingResult = Readonly<{
  answer: string;
  grounded: boolean;
  /** Which rule changed the reply, if any. */
  rule: 'unknown-refs-removed' | 'not-found-prefix-removed' | 'uncited-facts' | null;
}>;

const MARKER = /\[(F?\d+)\]/gu;
const HAS_MARKER = /\[F?\d+\]/u;
const NOT_FOUND_SENTENCE = /^\s*I couldn['’]t find that in the knowledge base\.?\s*/iu;
const FACT_LIKE = /\d|"[^"\n]{2,80}"|“[^”\n]{2,80}”|\*\*[^*\n]{2,80}\*\*/u;

export class GroundingService {
  static check(
    reply: string,
    references: readonly Readonly<{ ref: string }>[],
  ): GroundingResult {
    const known = new Set(references.map(({ ref }) => ref));
    let rule: GroundingResult['rule'] = null;

    // 1. Drop markers for references that were never supplied.
    let answer = reply.replace(MARKER, (marker, ref: string) => {
      if (known.has(ref)) return marker;
      rule = 'unknown-refs-removed';

      return '';
    });

    // 2. A not-found line followed by an answer contradicts itself; keep the answer.
    const rest = answer.replace(NOT_FOUND_SENTENCE, '');
    if (rest !== answer && rest.trim() && HAS_MARKER.test(rest)) {
      answer = rest;
      rule = 'not-found-prefix-removed';
    }

    // 3. Facts stated without any citation while evidence was available.
    const cites = HAS_MARKER.test(answer);
    if (
      known.size > 0 &&
      !cites &&
      !NOT_FOUND_SENTENCE.test(answer) &&
      FACT_LIKE.test(answer)
    )
      return { answer: NOT_FOUND, grounded: false, rule: 'uncited-facts' };

    return { answer: answer.trim() || NOT_FOUND, grounded: true, rule };
  }
}

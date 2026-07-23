export const INSUFFICIENT_EVIDENCE_RESPONSE = "I couldn't find enough information in the knowledge base.";

const insufficiency = /(?:could(?:n't| not) find enough information|not enough information|insufficient (?:information|evidence)|information is unavailable|unable to provide (?:a )?(?:detailed |full )?(?:answer|summary)|won't be able to provide)/i;

export class GroundedAnswerService {
  static sanitize(answer: string): string {
    return insufficiency.test(answer) ? INSUFFICIENT_EVIDENCE_RESPONSE : answer.trim();
  }
}

import { describe, expect, it } from 'vitest';
import { GroundedAnswerService, INSUFFICIENT_EVIDENCE_RESPONSE } from '@/services/chat';

describe('GroundedAnswerService', () => {
  it('removes claims appended to an insufficient-evidence response', () => {
    expect(GroundedAnswerService.sanitize("I couldn't find enough information in the knowledge base. However, Interstellar is a 2014 film directed by Christopher Nolan.")).toBe(INSUFFICIENT_EVIDENCE_RESPONSE);
  });

  it('preserves a grounded answer when no insufficiency language is present', () => {
    expect(GroundedAnswerService.sanitize('The supplied plot evidence describes a journey through a wormhole.')).toBe('The supplied plot evidence describes a journey through a wormhole.');
  });
});

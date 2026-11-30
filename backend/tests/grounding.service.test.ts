import { describe, expect, it } from 'vitest';
import { GroundingService, NOT_FOUND } from '@/services/chat/generation';

const refs = [{ ref: '1' }, { ref: '2' }, { ref: 'F1' }];

describe('GroundingService', () => {
  it('passes a cited answer unchanged', () => {
    expect(
      GroundingService.check('Inception was directed by Christopher Nolan [F1].', refs),
    ).toEqual({
      answer: 'Inception was directed by Christopher Nolan [F1].',
      grounded: true,
      rule: null,
    });
  });

  it('rejects uncited numbers when evidence was supplied', () => {
    expect(GroundingService.check('Inception grossed $839 million.', refs)).toEqual({
      answer: NOT_FOUND,
      grounded: false,
      rule: 'uncited-facts',
    });
  });

  it('treats citations to unknown labels as uncited', () => {
    expect(GroundingService.check('It runs 148 minutes [7].', refs).rule).toBe(
      'uncited-facts',
    );
  });

  it('lets small talk and a plain not-found reply through', () => {
    expect(
      GroundingService.check('Hi! Ask me anything about movies.', refs).grounded,
    ).toBe(true);
    expect(GroundingService.check(NOT_FOUND, refs).answer).toBe(NOT_FOUND);
  });

  it('allows uncited numbers when there was no evidence', () => {
    expect(
      GroundingService.check('I can help with 2 kinds of questions.', []).grounded,
    ).toBe(true);
  });
});

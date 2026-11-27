import { describe, expect, it } from 'vitest';
import { GroundingService, NOT_FOUND } from '@/services/chat/generation';

const refs = [{ ref: '1' }, { ref: '2' }, { ref: 'F1' }];

describe('GroundingService', () => {
  it('passes a cited answer unchanged', () => {
    const result = GroundingService.check(
      'Inception was directed by Christopher Nolan [F1].',
      refs,
    );
    expect(result).toEqual({
      answer: 'Inception was directed by Christopher Nolan [F1].',
      grounded: true,
      rule: null,
    });
  });

  it('removes markers that point to no reference', () => {
    const result = GroundingService.check('It runs 148 minutes [1][7].', refs);
    expect(result.answer).toBe('It runs 148 minutes [1].');
    expect(result.rule).toBe('unknown-refs-removed');
  });

  it('drops a not-found line when a cited answer follows', () => {
    const result = GroundingService.check(
      "I couldn't find that in the knowledge base. Rear Window got four nominations [2].",
      refs,
    );
    expect(result.answer).toBe('Rear Window got four nominations [2].');
    expect(result.rule).toBe('not-found-prefix-removed');
  });

  it('rejects uncited numbers when evidence was supplied', () => {
    const result = GroundingService.check('Inception grossed $839 million.', refs);
    expect(result).toEqual({ answer: NOT_FOUND, grounded: false, rule: 'uncited-facts' });
  });

  it('lets small talk through without citations', () => {
    const result = GroundingService.check('Hi! Ask me anything about movies.', refs);
    expect(result.grounded).toBe(true);
    expect(result.answer).toBe('Hi! Ask me anything about movies.');
  });

  it('keeps a plain not-found reply', () => {
    expect(GroundingService.check(NOT_FOUND, refs).answer).toBe(NOT_FOUND);
  });
});

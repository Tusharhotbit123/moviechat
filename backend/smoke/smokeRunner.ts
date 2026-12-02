import { SmokeSession } from './smokeSession.js';
import type { SmokeExpectation, SmokeScenario, SmokeTurn } from './smoke.types.js';

const normalize = (value: string): string =>
  value
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const INSUFFICIENT_EVIDENCE_RESPONSE = 'I couldn\'t find that in the knowledge base.';

const includes = (values: string[], expected: string[]): boolean => {

  const normalized = values.map(normalize);

  return expected.every((item) => normalized.includes(normalize(item)));

};

const requireCheck = (condition: boolean, message: string): void => {

  if (!condition) throw new Error(message);

};

const validate = (expect: SmokeExpectation, turn: SmokeTurn): void => {

  if (expect.entities)
    requireCheck(includes(turn.resolvedMovies, expect.entities), `expected entities ${expect.entities.join(', ')}`);
  if (expect.minimumChunks !== undefined)
    requireCheck(
      turn.retrievedChunks >= expect.minimumChunks,
      `expected at least ${expect.minimumChunks} chunks, received ${turn.retrievedChunks}`,
    );
  if (expect.maximumChunks !== undefined)
    requireCheck(
      turn.retrievedChunks <= expect.maximumChunks,
      `expected at most ${expect.maximumChunks} chunks, received ${turn.retrievedChunks}`,
    );
  // There is no entity memory any more: memory checks look at the movies the answer cites.
  if (expect.activeMovie)
    requireCheck(
      includes(turn.resolvedMovies, [expect.activeMovie]),
      `expected the answer to be about ${expect.activeMovie}`,
    );
  if (expect.minimumRecommendations !== undefined)
    requireCheck(
      turn.resolvedMovies.length >= expect.minimumRecommendations,
      `expected at least ${expect.minimumRecommendations} cited movies`,
    );
  if (expect.comparedMovies)
    requireCheck(
      includes(turn.resolvedMovies, expect.comparedMovies),
      `expected compared movies ${expect.comparedMovies.join(', ')}`,
    );
  if (expect.answerMustNotFallback)
    requireCheck(
      !turn.fallback && turn.answer !== INSUFFICIENT_EVIDENCE_RESPONSE,
      'grounded answer unexpectedly fell back',
    );
  if (expect.fallbackOrClarification)
    requireCheck(
      turn.fallback || turn.answer.trim().endsWith('?'),
      'unknown entity neither clarified nor triggered the grounding fallback',
    );
  if (expect.answerContainsAny)
    requireCheck(
      expect.answerContainsAny.some((value) => normalize(turn.answer).includes(normalize(value))),
      `answer did not contain any of: ${expect.answerContainsAny.join(', ')}`,
    );
  if (expect.answerExcludes)
    requireCheck(
      expect.answerExcludes.every((value) => !normalize(turn.answer).includes(normalize(value))),
      `answer repeated a forbidden unsupported claim`,
    );

};

/** Runs every scenario, even after a failure, and returns how many failed. */
export const runSmokeSuite = async (scenarios: SmokeScenario[]): Promise<number> => {

  let failed = 0;

  for (const [index, scenario] of scenarios.entries()) {

    const session = new SmokeSession();
    let finalTurn: SmokeTurn | null = null;
    try {

      for (const query of scenario.turns) finalTurn = await session.turn(query);
      if (!finalTurn) throw new Error('scenario has no turns');
      validate(scenario.expect, finalTurn);
      process.stdout.write(`✓ ${index + 1}/${scenarios.length} ${scenario.id}\n`);

    } catch (error) {

      failed++;
      process.stderr.write(`✗ ${index + 1}/${scenarios.length} ${scenario.id}: ${error instanceof Error ? error.message : String(error)}\n`);
      if (finalTurn) process.stderr.write(`  answer: ${finalTurn.answer.replace(/\s+/gu, ' ').slice(0, 300)}\n`);

    }

  }
  process.stdout.write(`\n${scenarios.length - failed}/${scenarios.length} smoke scenarios passed\n`);

  return failed;

};

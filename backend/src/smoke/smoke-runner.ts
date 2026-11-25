import { SmokeSession } from './smoke-session.js';
import type { SmokeExpectation, SmokeScenario, SmokeTurn } from './smoke.types.js';

const normalize = (value: string): string =>
  value
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const INSUFFICIENT_EVIDENCE_RESPONSE =
  "I couldn't find enough information in the knowledge base.";

const groupMembers = (
  turn: SmokeTurn,
  kind: 'comparison' | 'recommendation',
  before = false,
): string[] =>
  (before ? turn.contextBefore : turn.contextAfter).flatMap(({ groups }) =>
    groups.filter((group) => group.kind === kind).flatMap(({ members }) => members),
  );

const includes = (values: string[], expected: string[]): boolean => {
  const normalized = values.map(normalize);

  return expected.every((item) => normalized.includes(normalize(item)));
};

const requireCheck = (condition: boolean, message: string): void => {
  if (!condition) throw new Error(message);
};

const validate = (expect: SmokeExpectation, turn: SmokeTurn): void => {
  if (expect.intent)
    requireCheck(
      String(turn.understanding.intent) === expect.intent,
      `expected intent ${expect.intent}, received ${turn.understanding.intent}`,
    );
  if (expect.entities)
    requireCheck(
      includes(
        [...turn.understanding.entities.map(({ name }) => name), ...turn.resolvedMovies],
        expect.entities,
      ),
      `expected entities ${expect.entities.join(', ')}`,
    );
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
  if (expect.activeMovie)
    requireCheck(
      turn.contextAfter.some(({ entities }) =>
        entities.some(
          ({ type, name }) =>
            type === 'MOVIE' && normalize(name) === normalize(expect.activeMovie!),
        ),
      ),
      `expected active movie ${expect.activeMovie}`,
    );
  if (expect.minimumRecommendations !== undefined)
    requireCheck(
      groupMembers(turn, 'recommendation').length >= expect.minimumRecommendations,
      `expected at least ${expect.minimumRecommendations} persisted recommendation`,
    );
  if (expect.comparedMovies)
    requireCheck(
      includes(groupMembers(turn, 'comparison'), expect.comparedMovies),
      `expected compared movies ${expect.comparedMovies.join(', ')}`,
    );
  if (expect.usesRecommendationContext)
    requireCheck(
      groupMembers(turn, 'recommendation', true).length > 0 &&
        turn.understanding.entities.some(({ name }) =>
          groupMembers(turn, 'recommendation', true).some(
            (movie) => normalize(movie) === normalize(name),
          ),
        ),
      'planner did not use lastRecommendation',
    );
  if (expect.answerMustNotFallback)
    requireCheck(
      !turn.fallback && turn.answer !== INSUFFICIENT_EVIDENCE_RESPONSE,
      'grounded answer unexpectedly fell back',
    );
  if (expect.fallbackOrClarification)
    requireCheck(
      turn.fallback || String(turn.understanding.intent) === 'CLARIFICATION',
      'unknown entity neither clarified nor triggered the grounding fallback',
    );
  if (expect.answerContainsAny)
    requireCheck(
      expect.answerContainsAny.some((value) =>
        normalize(turn.answer).includes(normalize(value)),
      ),
      `answer did not contain any of: ${expect.answerContainsAny.join(', ')}`,
    );
  if (expect.answerExcludes)
    requireCheck(
      expect.answerExcludes.every(
        (value) => !normalize(turn.answer).includes(normalize(value)),
      ),
      `answer repeated a forbidden unsupported claim`,
    );
};

export const runSmokeSuite = async (scenarios: SmokeScenario[]): Promise<void> => {
  for (const [index, scenario] of scenarios.entries()) {
    const session = new SmokeSession();
    let finalTurn: SmokeTurn | null = null;
    try {
      for (const query of scenario.turns) finalTurn = await session.turn(query);
      if (!finalTurn) throw new Error('scenario has no turns');
      validate(scenario.expect, finalTurn);
      process.stdout.write(`✓ ${index + 1}/${scenarios.length} ${scenario.id}\n`);
    } catch (error) {
      process.stderr.write(
        `✗ ${scenario.id}: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      throw error;
    }
  }
  process.stdout.write(`\n${scenarios.length} smoke scenarios passed\n`);
};

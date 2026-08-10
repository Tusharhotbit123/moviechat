import { INSUFFICIENT_EVIDENCE_RESPONSE } from '@/services/chat/conversation/conversation-response.constants.js';
import { SmokeSession } from './smoke-session.js';
import type { SmokeExpectation, SmokeScenario, SmokeTurn } from './smoke.types.js';

const normalize = (value: string): string =>
  value.normalize('NFKD').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const includes = (values: string[], expected: string[]): boolean => {
  const normalized = values.map(normalize);

  return expected.every((item) => normalized.includes(normalize(item)));
};

const requireCheck = (condition: boolean, message: string): void => {
  if (!condition) throw new Error(message);
};

const validate = (expect: SmokeExpectation, turn: SmokeTurn): void => {
  if (expect.intent)
    requireCheck(String(turn.plan.intent) === expect.intent,
      `expected intent ${expect.intent}, received ${turn.plan.intent}`);
  if (expect.entities)
    requireCheck(includes([...turn.plan.entities, ...turn.resolvedMovies], expect.entities),
      `expected entities ${expect.entities.join(', ')}`);
  if (expect.operationTypes) {
    const actual = turn.plan.executionPlan.operations.map(({ type }) => type);
    requireCheck(JSON.stringify(actual) === JSON.stringify(expect.operationTypes),
      `expected operations ${expect.operationTypes.join(' → ')}, received ${actual.join(' → ')}`);
  }
  if (expect.minimumChunks !== undefined)
    requireCheck(turn.retrievedChunks >= expect.minimumChunks,
      `expected at least ${expect.minimumChunks} chunks, received ${turn.retrievedChunks}`);
  if (expect.maximumChunks !== undefined)
    requireCheck(turn.retrievedChunks <= expect.maximumChunks,
      `expected at most ${expect.maximumChunks} chunks, received ${turn.retrievedChunks}`);
  if (expect.activeMovie)
    requireCheck(normalize(turn.stateAfter.activeMovie ?? '') === normalize(expect.activeMovie),
      `expected activeMovie ${expect.activeMovie}, received ${turn.stateAfter.activeMovie}`);
  if (expect.activeTopic)
    requireCheck(turn.stateAfter.activeTopic === expect.activeTopic,
      `expected activeTopic ${expect.activeTopic}, received ${turn.stateAfter.activeTopic}`);
  if (expect.minimumRecommendations !== undefined)
    requireCheck(turn.stateAfter.lastRecommendation.length >= expect.minimumRecommendations,
      `expected at least ${expect.minimumRecommendations} persisted recommendation`);
  if (expect.comparedMovies)
    requireCheck(includes(turn.stateAfter.lastComparedMovies, expect.comparedMovies),
      `expected compared movies ${expect.comparedMovies.join(', ')}`);
  if (expect.usesRecommendationContext)
    requireCheck(turn.stateBefore.lastRecommendation.length > 0
      && turn.plan.entities.some((entity) =>
        turn.stateBefore.lastRecommendation.some((movie) => normalize(movie) === normalize(entity))),
    'planner did not use lastRecommendation');
  if (expect.answerMustNotFallback)
    requireCheck(!turn.fallback && turn.answer !== INSUFFICIENT_EVIDENCE_RESPONSE,
      'grounded answer unexpectedly fell back');
  if (expect.fallbackOrClarification)
    requireCheck(turn.fallback || turn.plan.needsClarification,
      'unknown entity neither clarified nor triggered the grounding fallback');
  if (expect.answerContainsAny)
    requireCheck(expect.answerContainsAny.some((value) =>
      normalize(turn.answer).includes(normalize(value))),
    `answer did not contain any of: ${expect.answerContainsAny.join(', ')}`);
  if (expect.answerExcludes)
    requireCheck(expect.answerExcludes.every((value) =>
      !normalize(turn.answer).includes(normalize(value))),
    `answer repeated a forbidden unsupported claim`);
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
      process.stderr.write(`✗ ${scenario.id}: ${
        error instanceof Error ? error.message : String(error)
      }\n`);
      throw error;
    }
  }
  process.stdout.write(`\n${scenarios.length} smoke scenarios passed\n`);
};

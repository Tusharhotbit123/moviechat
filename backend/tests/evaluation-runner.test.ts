import { describe, expect, it } from 'vitest';
import type { ExecutionResult } from '@/interfaces/execution';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import {
  EvaluationRunner,
  formatConsoleReport,
  formatMarkdownReport,
  loadEvaluationDataset,
  summarizeEvaluation,
} from '@/evaluation';
import { ConversationStateService } from '@/services/conversations';
import type { TurnTrace } from '@/evaluation';

const plan: QueryPlan = {
  intent: Intent.SECTION_QUERY,
  entities: ['The Matrix'],
  filters: {},
  section: 'plot',
  retrievalStrategy: 'SECTION',
  rewrittenQuery: 'What happens in The Matrix?',
  needsClarification: false,
  executionPlan: {
    operations: [
      { type: 'ENTITY_LOOKUP', entity: 'The Matrix' },
      { type: 'VECTOR_SEARCH' },
    ],
  },
};

const execution: ExecutionResult = {
  structuredData: {
    movies: [{ id: 'movie-1', title: 'The Matrix' }],
    entityResolution: { resolved: true, title: 'The Matrix', movieId: 'movie-1' },
  },
  documents: [],
  metadata: { retrievedChunks: 2 },
  evidence: {
    structuredData: {},
    confidence: 0.9,
    metadata: {},
    items: [{
      source: 'wikipedia',
      movieId: 'movie-1',
      section: 'Plot',
      score: 0.9,
      confidence: 0.9,
      text: 'Neo discovers that reality is a simulated world.',
      metadata: {},
      provenance: {
        title: 'The Matrix',
        wikipediaUrl: 'https://en.wikipedia.org/wiki/The_Matrix',
        chunkId: 'chunk-1',
        documentId: 'document-1',
        retrievalScore: 0.9,
      },
    }],
  },
  context: {
    evidence: [],
    documents: [{
      id: 'chunk-1',
      documentId: 'document-1',
      title: 'The Matrix',
      content: 'Neo discovers that reality is a simulated world.',
      sourceUri: 'https://en.wikipedia.org/wiki/The_Matrix',
      score: 0.9,
      metadata: { section: 'Plot', movieId: 'movie-1' },
    }],
    context: '',
    characterCount: 48,
    estimatedTokenCount: 12,
  },
};
execution.context!.evidence = execution.evidence!.items;

const testCase = {
  query: 'What happens in The Matrix?',
  expected_movie: 'The Matrix',
  expected_sections: ['Plot'],
  expected_contains: ['Neo'],
  expected_not_contains: ['Batman'],
};

describe('EvaluationRunner', () => {
  it('loads the categorized 200-case conversational dataset', async () => {
    const cases = await loadEvaluationDataset('evaluation/conversation-evaluation-200.json');

    expect(cases).toHaveLength(200);
    expect(new Set(cases.map((item) => 'category' in item ? item.category : 'legacy')).size)
      .toBe(21);
  });

  it('scores a grounded response using evidence and citations instead of exact wording', async () => {
    const runner = new EvaluationRunner({
      plan: async () => plan,
      execute: async () => execution,
      answer: async () => 'Neo discovers that his reality is simulated.',
    });
    const report = await runner.run([testCase], 'fixture.json');

    expect(report.summary).toMatchObject({
      plannerAccuracy: 100,
      entityResolution: 100,
      retrievalAccuracy: 100,
      groundedResponses: 100,
      fallbackRate: 0,
      averageRetrievedChunks: 2,
    });
    expect(report.cases[0]).toMatchObject({
      groundedCitations: true,
      evidenceSectionsSelected: ['Plot'],
      resolvedMovie: 'The Matrix',
    });
  });

  it('records unsupported expected evidence as a fallback without calling the LLM', async () => {
    let answerCalls = 0;
    const runner = new EvaluationRunner({
      plan: async () => plan,
      execute: async () => execution,
      answer: async () => {
        answerCalls += 1;

        return 'An unsupported answer';
      },
    });
    const report = await runner.run([{
      ...testCase,
      expected_contains: ['Morpheus owns a spaceship'],
    }], 'fixture.json');

    expect(answerCalls).toBe(0);
    expect(report.cases[0]).toMatchObject({
      retrievalSuccess: false,
      groundedResponse: false,
      fallbackTriggered: true,
    });
  });

  it('isolates case failures so the full dataset still produces a report', async () => {
    const runner = new EvaluationRunner({
      plan: async () => {
        throw new Error('planner unavailable');
      },
      execute: async () => execution,
      answer: async () => '',
    });
    const report = await runner.run([testCase], 'fixture.json');

    expect(report.cases[0]).toMatchObject({
      plannerSuccess: false,
      fallbackTriggered: true,
      error: 'planner unavailable',
    });
    expect(summarizeEvaluation(report.cases).fallbackRate).toBe(100);
    expect(formatConsoleReport(report)).toContain('Planner Accuracy');
  });

  it('creates an isolated session per conversational case and replays prior user turns', async () => {
    let sessions = 0;
    const queriesBySession: string[][] = [];
    const conversationalCase = {
      id: 'conversation-1',
      category: 'pronoun_resolution',
      initial_conversation: [
        { role: 'user' as const, content: 'Tell me about Interstellar.' },
        { role: 'assistant' as const, content: 'A grounded overview.' },
      ],
      user_query: 'Who directed it?',
      expected_resolved_entities: ['Interstellar'],
      expected_evidence_sections: ['SUMMARY'],
      expected_execution_plan: [
        { type: 'ENTITY_LOOKUP' as const, entity: 'Interstellar' },
        { type: 'VECTOR_SEARCH' as const },
      ],
      expected_retrieval_scope: { mode: 'MOVIE_IDS', movies: ['Interstellar'] },
      expected_behavior: {
        outcome: 'GROUNDED_ANSWER' as const,
        needs_clarification: false,
        assertions: ['identify the director'],
        forbidden_claims: [],
      },
    };
    const conversationalPlan: QueryPlan = {
      ...plan,
      entities: ['Interstellar'],
      section: 'summary',
      rewrittenQuery: 'Who directed Interstellar?',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    };
    const makeTrace = (query: string, stateBefore = ConversationStateService.empty()): TurnTrace => ({
      userQuery: query,
      plannerOutput: conversationalPlan,
      executionPlan: conversationalPlan.executionPlan.operations,
      entityResolution: { title: 'Interstellar', movieId: 'movie-1' },
      retrievedChunks: [{
        id: 'chunk-1',
        title: 'Interstellar',
        section: 'SUMMARY',
        sourceUri: 'https://example.test/interstellar',
        content: 'Christopher Nolan directed Interstellar.',
      }],
      evidenceSections: ['SUMMARY'],
      finalPrompt: [],
      finalAnswer: 'Christopher Nolan directed Interstellar.',
      conversationStateBefore: stateBefore,
      conversationStateAfter: {
        ...stateBefore,
        activeMovie: 'Interstellar',
        activeEntities: ['Interstellar'],
      },
      latencyMs: 5,
      retrievalScope: {
        mode: 'MOVIE_IDS',
        movies: ['Interstellar'],
        movieIds: ['movie-1'],
      },
      fallbackTriggered: false,
    });
    const runner = new EvaluationRunner({
      createSession: () => {
        const index = sessions++;
        queriesBySession[index] = [];
        let state = ConversationStateService.empty();

        return {
          runTurn: async (query) => {
            queriesBySession[index]!.push(query);
            const trace = makeTrace(query, state);
            state = trace.conversationStateAfter;

            return trace;
          },
          close: async () => {},
        };
      },
      judge: async () => ({
        assertionsSatisfied: true,
        forbiddenClaimsAbsent: true,
        grounded: true,
        notes: [],
      }),
    });

    const report = await runner.run(
      [conversationalCase, { ...conversationalCase, id: 'conversation-2' }],
      'fixture.json',
    );

    expect(sessions).toBe(2);
    expect(queriesBySession).toEqual([
      ['Tell me about Interstellar.', 'Who directed it?'],
      ['Tell me about Interstellar.', 'Who directed it?'],
    ]);
    expect(report.summary).toMatchObject({ totalCases: 2, passed: 2, failed: 0 });
    expect(report.cases[0]?.turns).toHaveLength(2);
    expect(report.cases[0]?.conversationTranscript[1]?.content).toBe('A grounded overview.');
  });

  it('includes detailed failures and category breakdown in Markdown output', async () => {
    const runner = new EvaluationRunner({
      plan: async () => {
        throw new Error('planner unavailable');
      },
      execute: async () => execution,
      answer: async () => '',
    });
    const report = await runner.run([testCase], 'fixture.json');
    const markdown = formatMarkdownReport(report);

    expect(markdown).toContain('Failure breakdown by category');
    expect(markdown).toContain('Root cause');
    expect(markdown).toContain('Planner output');
    expect(markdown).toContain('Retrieved evidence');
  });
});

import { describe, expect, it } from 'vitest';
import type { EvidenceItem } from '@/interfaces/evidence';
import type { ExecutionResult } from '@/interfaces/execution';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import {
  AnswerComposer,
  buildComposedAnswerPrompt,
} from '@/services/chat';
import { ConversationStateService } from '@/services/conversations';

const evidence = (
  section: string,
  text = `${section} evidence for Titanic.`,
  confidence = 0.9,
  chunkId = `chunk-${section.toLocaleLowerCase()}`,
): EvidenceItem => ({
  source: 'wikipedia',
  movieId: 'movie-titanic',
  section,
  score: confidence,
  confidence,
  text,
  metadata: {},
  provenance: {
    title: 'Titanic',
    wikipediaUrl: 'https://example.test/titanic',
    chunkId,
    documentId: 'document-titanic',
    retrievalScore: confidence,
  },
});

const execution = (items: EvidenceItem[] = [evidence('SUMMARY')]): ExecutionResult => ({
  structuredData: {
    movies: [{
      id: 'movie-titanic',
      title: 'Titanic',
      runtime: 194,
      genres: ['Drama', 'Romance'],
    }],
  },
  documents: items.map((item) => ({
    id: item.provenance.chunkId,
    documentId: item.provenance.documentId,
    title: item.provenance.title,
    content: item.text,
    sourceUri: item.provenance.wikipediaUrl,
    score: item.score,
    metadata: { movieId: item.movieId, section: item.section },
  })),
  metadata: {},
  evidence: {
    items,
    structuredData: {},
    confidence: items[0]?.confidence ?? 0,
    metadata: {},
  },
});

const plan = (
  intent: Intent,
  section: string | null,
  query: string,
): QueryPlan => ({
  intent,
  entities: intent === Intent.GENERAL_CHAT ? [] : ['Titanic'],
  section,
  filters: {},
  retrievalStrategy: intent === Intent.GENERAL_CHAT ? 'NONE'
    : intent === Intent.COMPARISON ? 'COMPARISON'
      : [Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(intent)
        ? 'CATALOG' : intent === Intent.DISCOVERY ? 'CATALOG'
          : section ? 'SECTION' : 'HYBRID',
  needsClarification: false,
  rewrittenQuery: query,
  executionPlan: {
    operations: intent === Intent.GENERAL_CHAT
      ? [] : [{ type: 'VECTOR_SEARCH' }],
  },
  linkedEntities: intent === Intent.GENERAL_CHAT ? [] : [{
    id: 'movie-titanic',
    type: 'MOVIE',
    title: 'Titanic',
    aliases: [],
    confidence: 0.99,
  }],
});

describe('AnswerComposer', () => {
  it.each([
    ['Summarize Titanic', Intent.SECTION_QUERY, 'summary', 'SUMMARY'],
    ['Explain the plot', Intent.SECTION_QUERY, 'plot', 'PLOT'],
    ['Explain the ending', Intent.SECTION_QUERY, 'ending', 'ENDING'],
    ['What was its budget?', Intent.MOVIE_FACT, null, 'FACT'],
    ['Give budget and awards', Intent.MOVIE_FACT, null, 'FACT_COLLECTION'],
    ['Tell me trivia', Intent.SECTION_QUERY, 'summary', 'TRIVIA'],
    ['Who is in the cast?', Intent.SECTION_QUERY, 'cast', 'CAST'],
    ['Who was the director?', Intent.SECTION_QUERY, 'director', 'DIRECTOR'],
    ['Explain the timeline', Intent.EXPLANATION, null, 'TIMELINE'],
    ['Compare Titanic and Avatar', Intent.COMPARISON, null, 'COMPARISON'],
    ['Recommend similar movies', Intent.RECOMMENDATION, null, 'RECOMMENDATION'],
    ['Find matching movies', Intent.DISCOVERY, null, 'SEARCH_RESULTS'],
    ['Hello', Intent.GENERAL_CHAT, null, 'GENERAL_CHAT'],
    ['Who are you?', Intent.GENERAL_CHAT, null, 'INTRODUCTION'],
  ] as const)('selects %s answer strategy', (
    query,
    intent,
    section,
    answerType,
  ) => {
    const context = AnswerComposer.compose({
      query,
      plan: plan(intent, section, query),
      execution: execution(),
      conversationState: ConversationStateService.empty(),
      history: [],
    });

    expect(context.answerType).toBe(answerType);
    expect(context.answerGoal).toBeTruthy();
    expect(context.suggestedResponseStructure.length).toBeGreaterThan(0);
  });

  it('removes weak and duplicate evidence before generation', () => {
    const strong = evidence('BUDGET', 'Titanic had a reported production budget.', 0.9);
    const duplicate = evidence(
      'BUDGET',
      'Titanic had a reported production budget.',
      0.8,
      'chunk-duplicate',
    );
    const weak = evidence('TRIVIA', 'Uncertain trivia.', 0.2, 'chunk-weak');
    const context = AnswerComposer.compose({
      query: 'What was the budget?',
      plan: plan(Intent.MOVIE_FACT, 'budget', 'What was the budget?'),
      execution: execution([strong, duplicate, weak]),
      conversationState: ConversationStateService.empty(),
      history: [],
    });

    expect(context.evidence).toHaveLength(1);
    expect(context.evidence[0]).toMatchObject({
      section: 'BUDGET',
      importance: 'HIGH',
      confidence: 0.9,
    });
  });

  it('persists long answers and spoiler preferences into composition', () => {
    let state = ConversationStateService.applyAnswerPreferences(
      ConversationStateService.empty(),
      'Please use longer answers and avoid spoilers.',
    );
    state = ConversationStateService.applyAnswerPreferences(
      state,
      'I prefer science fiction.',
    );
    const context = AnswerComposer.compose({
      query: 'Summarize Titanic',
      plan: plan(Intent.SECTION_QUERY, 'summary', 'Summarize Titanic'),
      execution: execution(),
      conversationState: state,
      history: [],
    });
    const prompt = buildComposedAnswerPrompt('Summarize Titanic', context);

    expect(context.conversationContext.preferences).toMatchObject({
      answerLength: 'LONG',
      spoilerPreference: 'AVOID',
      preferredGenres: ['Science Fiction'],
    });
    expect(prompt[0]?.content).toContain('thorough, well-organized');
    expect(prompt[0]?.content).toContain('Avoid spoilers');
  });

  it('permits spoilers for an explicitly requested ending', () => {
    const state = ConversationStateService.applyAnswerPreferences(
      ConversationStateService.empty(),
      'Avoid spoilers.',
    );
    const context = AnswerComposer.compose({
      query: 'Explain the ending of Titanic',
      plan: plan(Intent.SECTION_QUERY, 'ending', 'Explain the ending of Titanic'),
      execution: execution([evidence('ENDING')]),
      conversationState: state,
      history: [],
    });

    expect(context.conversationContext.preferences.spoilerPreference).toBe('ALLOW');
  });

  it('gives recommendation writing instructions without raw retrieval blocks', () => {
    const context = AnswerComposer.compose({
      query: 'Recommend movies like Titanic',
      plan: plan(
        Intent.RECOMMENDATION,
        null,
        'Recommend movies like Titanic',
      ),
      execution: execution([evidence('THEMES')]),
      conversationState: ConversationStateService.empty(),
      history: [],
    });
    const prompt = buildComposedAnswerPrompt(
      'Recommend movies like Titanic',
      context,
    );

    expect(prompt[0]?.content).toContain('Movie, match reason');
    expect(prompt[0]?.content).toContain('continue using your general movie knowledge');
    expect(prompt[0]?.content).toContain('ANSWER_CONTEXT');
    expect(prompt[0]?.content).not.toContain('<source');
  });
});

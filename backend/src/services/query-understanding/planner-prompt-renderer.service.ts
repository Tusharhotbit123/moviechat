import { QueryPlannerError } from '@/exceptions';
import { logger } from '@/logger';

const unresolvedPlaceholder = /\{\{[^{}]+\}\}/;

export class PlannerPromptRenderer {
  static readonly queryUnderstandingInstructions = `Before producing the JSON plan, privately analyze the request as a Query Understanding Engine:
1. Dependency: decide whether the current query is independent or requires prior conversation, ConversationState, or ResolvedReferences to be understood.
2. Entity continuity: identify entities explicitly present in the current query, entities implied by references, and entities available from prior context. Inherit prior entities only when the query depends on them; replace them when the user clearly introduces a new subject. Never let inherited context displace an explicit current entity.
3. True intent: infer what the user is actually trying to accomplish, including the requested aspect, comparison, recommendation, discovery constraints, or casual-chat purpose.
4. Entity extraction: distinguish identifiable domain entities from descriptive language. Domain entities include movie titles, franchises, actors, directors, studios, and characters. Encode them only in schema-compatible existing fields: movie titles referenced as concrete movies go in requestedEntities; directors, actors, franchises/collections, and other supported attributes go in constraints.filters. Never turn a preference or conversational phrase into an entity.
5. Retrieval necessity: decide whether external movie evidence is needed. Casual conversation needs none; an unresolved request needs clarification before retrieval; factual, discovery, comparison, recommendation, and movie-evaluation requests require the evidence represented by the existing fields.

Perform this analysis internally. Do not output the analysis, intermediate decisions, explanations, confidence, or any new fields. Output ONLY the existing structured JSON object.`;

  static serializeConversation(conversation?: unknown): string {
    if (conversation === undefined || conversation === null) return '';
    if (typeof conversation === 'string') return conversation;
    try {
      return JSON.stringify(conversation);
    } catch (error) {
      logger.error({ error }, 'Planner conversation serialization failed');
      throw new QueryPlannerError('PLANNER_PROMPT_RENDER_ERROR', 'Planner conversation could not be serialized', false, { cause: error });
    }
  }

  static render(template: string, values: {
    query?: string | null;
    conversation?: unknown;
    conversationState?: unknown;
    resolvedReferences?: unknown;
    nlpAnalysis?: unknown;
  }): string {
    const prompt = template
      .replaceAll(
        '{{queryUnderstandingInstructions}}',
        PlannerPromptRenderer.queryUnderstandingInstructions,
      )
      .replaceAll('{{query}}', values.query ?? '')
      .replaceAll('{{conversation}}', PlannerPromptRenderer.serializeConversation(values.conversation))
      .replaceAll('{{conversationState}}', PlannerPromptRenderer.serializeConversation(values.conversationState))
      .replaceAll('{{resolvedReferences}}', PlannerPromptRenderer.serializeConversation(values.resolvedReferences))
      .replaceAll('{{nlpAnalysis}}', PlannerPromptRenderer.serializeConversation(values.nlpAnalysis));
    const unresolved = prompt.match(unresolvedPlaceholder)?.[0];
    if (unresolved) {
      logger.error({ placeholder: unresolved }, 'Blocked unresolved planner prompt placeholder');
      throw new QueryPlannerError('PLANNER_PROMPT_RENDER_ERROR', `Unresolved planner prompt placeholder: ${unresolved}`, false);
    }

    return prompt;
  }
}

import { QueryPlannerError } from '@/exceptions';
import { logger } from '@/logger';

const unresolvedPlaceholder = /\{\{[^{}]+\}\}/;

export class PlannerPromptRenderer {

  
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
  }): string {
    const prompt = template
      .replaceAll('{{query}}', values.query ?? '')
      .replaceAll('{{conversation}}', PlannerPromptRenderer.serializeConversation(values.conversation))
      .replaceAll('{{conversationState}}', PlannerPromptRenderer.serializeConversation(values.conversationState))
      .replaceAll('{{resolvedReferences}}', PlannerPromptRenderer.serializeConversation(values.resolvedReferences));
    const unresolved = prompt.match(unresolvedPlaceholder)?.[0];
    if (unresolved) {
      logger.error({ placeholder: unresolved }, 'Blocked unresolved planner prompt placeholder');
      throw new QueryPlannerError('PLANNER_PROMPT_RENDER_ERROR', `Unresolved planner prompt placeholder: ${unresolved}`, false);
    }

    return prompt;
  }
}

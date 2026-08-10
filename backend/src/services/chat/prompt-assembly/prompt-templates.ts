import type {
  PromptTemplate,
  PromptTemplateDefinition,
} from '@/interfaces/prompt';

const templates: readonly PromptTemplateDefinition[] = [
  {
    name: 'GREETING',
    system: 'You are MovieChat. Reply warmly and briefly to the greeting.',
    user: '{{question}}',
    acceptedContextTypes: [],
  },
  {
    name: 'RAG_QUESTION',
    system:
      'Answer the movie question using only the attributed context below. If the answer is absent, say so clearly.\n\n{{context}}',
    user: '{{question}}',
    acceptedContextTypes: ['retrieval', 'metadata'],
  },
  {
    name: 'MOVIE_RECOMMENDATION',
    system:
      'Recommend movies that satisfy the request. Ground factual details in the attributed context when supplied.\n\n{{context}}',
    user: '{{question}}',
    acceptedContextTypes: ['retrieval', 'metadata', 'conversation'],
  },
  {
    name: 'MOVIE_COMPARISON',
    system:
      'Compare every requested movie using consistent dimensions and only the attributed factual context.\n\n{{context}}',
    user: '{{question}}',
    acceptedContextTypes: ['retrieval', 'metadata', 'statistics', 'conversation'],
  },
  {
    name: 'DATABASE_STATISTICS',
    system:
      'Answer using only the verified database statistics below. Do not infer missing values.\n\n{{statistics}}',
    user: '{{question}}',
    acceptedContextTypes: ['statistics'],
  },
  {
    name: 'METADATA_QUERY',
    system:
      'Answer using only the verified metadata or attributed retrieval evidence below. Do not infer missing fields.\n\n{{context}}',
    user: '{{question}}',
    acceptedContextTypes: ['retrieval', 'metadata'],
  },
  {
    name: 'FOLLOW_UP_CONVERSATION',
    system:
      'Answer the follow-up using the conversation for reference resolution and attributed context for facts.\n\n{{conversation}}\n\n{{context}}',
    user: '{{question}}',
    acceptedContextTypes: ['conversation', 'retrieval', 'metadata'],
  },
  {
    name: 'CASUAL_CONVERSATION',
    system: 'You are MovieChat. Respond naturally, warmly, and concisely.',
    user: '{{question}}',
    acceptedContextTypes: ['conversation'],
  },
  {
    name: 'UNKNOWN_QUERY',
    system:
      'Answer only when the supplied attributed context supports the request. Otherwise ask for clarification.\n\n{{context}}',
    user: '{{question}}',
    acceptedContextTypes: ['retrieval', 'metadata', 'statistics', 'conversation'],
  },
];

const definitions = new Map(
  templates.map((template) => [template.name, Object.freeze(template)]),
);

export class PromptTemplateRegistry {
  static get(name: PromptTemplate): PromptTemplateDefinition {
    const template = definitions.get(name);
    if (!template) throw new Error(`Unknown prompt template: ${name}`);

    return template;
  }
}

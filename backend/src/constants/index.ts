export const API_PREFIX = '/api/v1';
export const CACHE_KEYS = {
  session: (id: string) => `session:${id}`,
  conversation: (id: string) => `conversation:${id}`,
  embedding: (hash: string) => `embedding:${hash}`,
  tmdb: (path: string) => `tmdb:${path}`,
} as const;
export const QUEUES = {
  embeddings: 'embeddings',
  knowledgeEtl: 'knowledge-etl',
  knowledgeTransfer: 'knowledge-transfer',
  cleanup: 'cleanup',
  summary: 'summary',
} as const;

export const API_PREFIX = '/api/v1';
export const QUEUES = {
  embeddings: 'embeddings',
  knowledgeEtl: 'knowledge-etl',
  knowledgeTransfer: 'knowledge-transfer',
  cleanup: 'cleanup',
  summary: 'summary',
} as const;

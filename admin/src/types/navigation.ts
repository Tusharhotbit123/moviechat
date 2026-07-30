export type AdminPage =
  | 'overview'
  | 'ingestion'
  | 'history'
  | 'cache'
  | 'documents'
  | 'migration'
  | 'movies'
  | 'chat';

export const pageLabels: Record<AdminPage, string> = {
  overview: 'Overview',
  ingestion: 'Wikipedia ingestion',
  history: 'Ingestion history',
  cache: 'Wikipedia cache',
  documents: 'Knowledge base',
  migration: 'KB migration',
  movies: 'Movie explorer',
  chat: 'Chat playground',
};

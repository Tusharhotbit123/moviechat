export type AdminPage =
  | 'overview'
  | 'ingestion'
  | 'history'
  | 'cache'
  | 'documents'
  | 'movies'
  | 'chat';

export const pageLabels: Record<AdminPage, string> = {
  overview: 'Overview',
  ingestion: 'Wikipedia ingestion',
  history: 'Ingestion history',
  cache: 'Wikipedia cache',
  documents: 'Knowledge base',
  movies: 'Movie explorer',
  chat: 'Chat playground',
};

import type { ExecutionResult } from '@/interfaces/execution';

export const emptyExecutionResult = (): ExecutionResult => ({
  structuredData: {},
  documents: [],
  metadata: {},
});

export const mergeExecutionResults = (
  left: ExecutionResult,
  right: ExecutionResult,
): ExecutionResult => {
  const seen = new Set<string>();
  const documents = [...left.documents, ...right.documents].filter((document) => {
    const key = `${document.id}:${document.content}`;
    if (seen.has(key)) return false;
    seen.add(key);

    return true;
  });

  const leftMovies: unknown[] = Array.isArray(left.structuredData.movies)
    ? left.structuredData.movies as unknown[] : [];
  const rightMovies: unknown[] = Array.isArray(right.structuredData.movies)
    ? right.structuredData.movies as unknown[] : [];
  const movies = [...leftMovies, ...rightMovies].filter((movie, index, values) => {
    const id = movie && typeof movie === 'object' ? String((movie as Record<string, unknown>).id ?? '') : '';

    return !id || values.findIndex((candidate) =>
      candidate && typeof candidate === 'object'
      && String((candidate as Record<string, unknown>).id ?? '') === id) === index;
  });
  const structuredData = { ...left.structuredData, ...right.structuredData };
  if (leftMovies.length || rightMovies.length) structuredData.movies = movies;

  return {
    structuredData,
    documents,
    metadata: { ...left.metadata, ...right.metadata },
  };
};

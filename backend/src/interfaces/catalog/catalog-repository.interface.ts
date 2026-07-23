import type { Operation } from '@/interfaces/query-understanding';

export type CatalogMovie = Record<string, unknown>;
export type CatalogFilters = Omit<Extract<Operation, { type: 'METADATA_FILTER' }>, 'type'>;
export type CatalogGroupField = Extract<Operation, { type: 'GROUP_BY' }>['field'];
export type CatalogSortField = Extract<Operation, { type: 'SORT' }>['field'];
export type CatalogSortDirection = Extract<Operation, { type: 'SORT' }>['direction'];

export interface CatalogRepository {
  findMovie(entity: string): Promise<CatalogMovie | null>;
  findMovies(entities: string[]): Promise<CatalogMovie[]>;
  countMovies(filters?: CatalogFilters): Promise<number>;
  filterMovies(filters: CatalogFilters): Promise<CatalogMovie[]>;
  listMovies(): Promise<CatalogMovie[]>;
  groupMovies(
    field: CatalogGroupField,
    filters?: CatalogFilters,
  ): Promise<Record<string, CatalogMovie[]>>;
  sortMovies(field: CatalogSortField, direction: CatalogSortDirection, movieIds?: string[]): Promise<CatalogMovie[]>;
  limitMovies(limit: number, movieIds?: string[]): Promise<CatalogMovie[]>;
}

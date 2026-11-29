export type CatalogMovie = Record<string, unknown>;
type TextFilter = string | string[];
type NumberFilter = number | { gt?: number; gte?: number; lt?: number; lte?: number };
export type CatalogFilters = {
  title?: TextFilter;
  genre?: TextFilter;
  language?: TextFilter;
  year?: NumberFilter;
  runtime?: NumberFilter;
  director?: TextFilter;
  actor?: TextFilter;
  composer?: TextFilter;
  writer?: TextFilter;
  country?: TextFilter;
  certification?: TextFilter;
  award?: TextFilter;
  collection?: TextFilter;
};
export type CatalogGroupField =
  'decade' | 'genre' | 'language' | 'year' | 'director' | 'country' | 'certification';
export type CatalogSortField =
  'rating' | 'release_date' | 'runtime' | 'popularity' | 'title';
export type CatalogSortDirection = 'asc' | 'desc';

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
  sortMovies(
    field: CatalogSortField,
    direction: CatalogSortDirection,
    movieIds?: string[],
  ): Promise<CatalogMovie[]>;
  limitMovies(limit: number, movieIds?: string[]): Promise<CatalogMovie[]>;
}

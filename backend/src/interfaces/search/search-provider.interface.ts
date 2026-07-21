export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  engine: string;
}

export interface SearchProvider {
  search(query: string): Promise<SearchResult[]>;
}

export interface NormalizedQuery {
  raw: string;
  value: string;
}

export class QueryNormalizer {
  static normalize(query: string): NormalizedQuery {
    const value = query.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (!value) throw new Error('Query must not be empty');

    return { raw: query, value };
  }
}

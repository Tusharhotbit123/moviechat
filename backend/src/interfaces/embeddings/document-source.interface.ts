export interface RawDocument {
  sourceType: string;
  sourceUri: string;
  externalId?: string;
  title: string;
  content: string;
  metadata: Record<string, unknown>;
}
export type StaticDocumentSource = {
  readonly type: string;
  extract(input: unknown): Promise<RawDocument[]>;
};

import { createHash } from 'node:crypto';
import { prisma } from '@/config';
import type { RawDocument, StaticDocumentSource } from '@/interfaces/embeddings';
import { VectorRepository } from '@/repositories/rag';
import {
  CsvDocumentSource,
  JsonDocumentSource,
  MarkdownDocumentSource,
  TmdbDocumentSource,
} from './document-sources.js';
import { LocalEmbeddingService } from './local-embedding.service.js';

const sources = new Map<string, StaticDocumentSource>(
  [CsvDocumentSource, JsonDocumentSource, MarkdownDocumentSource, TmdbDocumentSource].map(
    (source) => [source.type, source],
  ),
);

export class EtlService {
  static async ingest(
    type: string,
    input: unknown,
    progress?: (processed: number, total: number) => Promise<void>,
    log?: (message: string) => Promise<void>,
  ): Promise<string[]> {
    const source = sources.get(type);
    if (!source) throw new Error(`Unsupported source: ${type}`);

    const docs = await source.extract(input);
    const warnings = (docs as RawDocument[] & { warnings?: string[] }).warnings ?? [];
    if (log) for (const warning of warnings) await log(warning);
    const ids: string[] = [];
    for (const [index, raw] of docs.entries()) {
      ids.push(await EtlService.process(raw));
      if (progress) await progress(index + 1, docs.length);
    }

    return ids;
  }

  private static clean(text: string): string {
    return text
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private static chunk(text: string, size = 1200, overlap = 150): string[] {
    const chunks: string[] = [];
    for (let start = 0; start < text.length; start += size - overlap) {
      chunks.push(text.slice(start, start + size));
      if (start + size >= text.length) break;
    }

    return chunks;
  }

  private static async process(raw: RawDocument): Promise<string> {
    const content = EtlService.clean(raw.content);
    const hash = createHash('sha256').update(content).digest('hex');
    const existing = await prisma.knowledgeDocument.findUnique({
      where: {
        sourceType_sourceUri: { sourceType: raw.sourceType, sourceUri: raw.sourceUri },
      },
      select: { id: true, contentHash: true, status: true, metadata: true },
    });
    const existingMetadata = existing?.metadata as Record<string, unknown> | undefined;
    if (
      existing?.status === 'READY' &&
      existing.contentHash === hash &&
      existingMetadata?.embeddingModel === LocalEmbeddingService.model
    )
      return existing.id;
    const metadata = {
      ...raw.metadata,
      embeddingModel: LocalEmbeddingService.model,
    };
    const doc = await prisma.knowledgeDocument.upsert({
      where: {
        sourceType_sourceUri: { sourceType: raw.sourceType, sourceUri: raw.sourceUri },
      },
      update: {
        title: raw.title,
        contentHash: hash,
        metadata,
        status: 'PROCESSING',
        error: null,
      },
      create: {
        sourceType: raw.sourceType,
        sourceUri: raw.sourceUri,
        ...(raw.externalId ? { externalId: raw.externalId } : {}),
        title: raw.title,
        contentHash: hash,
        metadata,
        status: 'PROCESSING',
      },
    });

    try {
      const texts = EtlService.chunk(content);
      const vectors = await LocalEmbeddingService.embed(texts);
      await VectorRepository.replaceChunks(
        doc.id,
        texts.map((value, index) => ({
          content: value,
          tokenCount: Math.ceil(value.length / 4),
          metadata,
          embedding: vectors[index]!,
        })),
      );
      await prisma.knowledgeDocument.update({
        where: { id: doc.id },
        data: { status: 'READY' },
      });

      return doc.id;
    } catch (error) {
      await prisma.knowledgeDocument.update({
        where: { id: doc.id },
        data: {
          status: 'FAILED',
          error: error instanceof Error ? error.message : 'Unknown error',
        },
      });
      throw error;
    }
  }
}

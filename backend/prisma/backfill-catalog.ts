import { prisma } from '../src/config/database.js';
import { logger } from '../src/config/logger/index.js';
import { CatalogWriterRepository } from '../src/repositories/movie-metadata/catalog-writer.repository.js';
import { WikipediaService } from '../src/services/knowledge/wikipedia/index.js';

const documents = await prisma.knowledgeDocument.findMany({
  where: { sourceType: 'wikipedia', status: 'READY' },
  include: { chunks: { orderBy: { chunkIndex: 'asc' } } },
});

let mappedChunks = 0;
for (const document of documents) {

  const metadata = document.metadata as Record<string, unknown>;
  const sections = Object.values(
    document.chunks.reduce<Record<string, { name: string; content: string; order: number }>>((result, chunk) => {

      const chunkMetadata = chunk.metadata as Record<string, unknown>;
      const name = String(chunkMetadata.section ?? 'Lead');
      const current = result[name];
      result[name] = {
        name,
        content: current ? `${current.content}\n\n${chunk.content}` : chunk.content,
        order: Number(chunkMetadata.sectionOrder ?? 0),
      };

      return result;

    }, {}),
  ).sort((left, right) => left.order - right.order);
  const pageId = Number(metadata.pageId ?? document.externalId);
  const revisionId = Number(metadata.revisionId ?? 0);
  const year = Number(metadata.movieYear ?? 0);
  if (!Number.isInteger(pageId) || !Number.isInteger(year) || year < 1800) {

    logger.warn({ documentId: document.id }, 'Skipped catalog backfill document with incomplete metadata');
    continue;

  }
  const wikipediaMovie = WikipediaService.mapMovie({
    input: {
      title: String(metadata.movieTitle ?? document.title),
      year,
      ...(typeof metadata.imdbId === 'string' ? { imdbId: metadata.imdbId } : {}),
      rowNumber: 0,
    },
    page: {
      pageId,
      revisionId,
      title: String(metadata.canonicalTitle ?? document.title),
      sourceUrl: String(metadata.sourceUrl ?? document.sourceUri),
      wikitext: '',
      html: '',
    },
    infobox:
      metadata.infobox && typeof metadata.infobox === 'object' ? (metadata.infobox as Record<string, string>) : {},
    sections,
  });
  await prisma.$transaction(async (tx) => {

    const movieId = await CatalogWriterRepository.upsert(wikipediaMovie, tx);
    await tx.knowledgeDocument.update({ where: { id: document.id }, data: { movieId } });

  });
  mappedChunks += document.chunks.length;

}

const summary = {
  documents: documents.length,
  movies: await prisma.movie.count(),
  genres: await prisma.genre.count(),
  people: await prisma.person.count(),
  personRelationships: await prisma.moviePerson.count(),
  chunks: await prisma.knowledgeChunk.count(),
  mappedChunks: await prisma.knowledgeChunk.count({ where: { document: { movieId: { not: null } } } }),
  newlyMappedChunks: mappedChunks,
};
logger.info(summary, 'Catalog backfill completed');
await prisma.$disconnect();

# Wikipedia movie ingestion

The knowledge pipeline accepts one input format: a UTF-8 CSV movie manifest. Wikipedia, accessed only through the MediaWiki API, is the sole content source. Each article is first normalized into one canonical movie model; that object feeds both the relational catalog and the existing PGVector chunks.

```csv
title,year,imdb_id
Arrival,2016,tt2543164
The Conversation,1974,
```

`title` and `year` are required. `imdb_id` is optional and, when supplied, is used only to disambiguate Wikipedia candidates; no request is made to IMDb.

Upload the file through `POST /api/v1/admin/etl/csv`. The queued worker processes rows sequentially and checkpoints each successfully persisted article. Re-uploading the manifest resumes naturally: documents whose Wikipedia revision and embedding model have not changed are logged and skipped. Individual resolution/fetch failures are logged without discarding completed rows.

## Pipeline services

- `CsvIngestionService` validates the manifest.
- `WikipediaResolver` identifies and validates an English Wikipedia film article.
- `MediaWikiClient` serializes GET requests, sends `maxlag` and a descriptive User-Agent, requests gzip, caches responses, deduplicates in-flight calls, honors `Retry-After`, and retries with exponential backoff plus jitter.
- `InfoboxExtractor` extracts film infobox fields without consulting another API.
- `SectionExtractor` preserves the lead and meaningful article section boundaries.
- `CanonicalMovieParser` normalizes metadata, people, genres, awards, and sections.
- `CatalogWriterRepository` idempotently upserts the movie and normalized relationships.
- `ChunkGenerator` chunks the same canonical movie's sections independently.
- `LocalEmbeddingService` embeds the resulting chunks.
- `WikipediaPersistenceService` atomically writes catalog relationships, replaces chunks, records page/revision identity, and links the knowledge document to its movie.
- `RetrievalService` searches only persisted `wikipedia` chunks.

Every chunk stores the input and canonical movie titles, year, optional IMDb ID, infobox, section name/order, canonical source URL, Wikipedia page ID, revision ID, global chunk index, embedding model, and embedding.

Reruns update movies, reuse unique people/genres/awards, replace relationships and chunks, and avoid duplicate catalog entities. Completion logs report movie, genre, person-relationship, chunk, and mapped-chunk counts; the synchronization check fails if any newly processed chunk lacks a catalog movie mapping.

After deploying the catalog migration to a database that already contains Wikipedia chunks, run `pnpm catalog:backfill`. It reconstructs canonical movies from stored ingestion metadata and section chunks, then links each document without replacing its content or embeddings.

## Configuration

All `MEDIAWIKI_*` settings are required and loaded from `backend/.env`; the application has no hard-coded Wikimedia endpoint or request-policy defaults. Set `MEDIAWIKI_USER_AGENT` to an application name/version and a monitored contact address. Apply Prisma migrations before starting workers.

The chat path does not call TMDB, IMDb, search engines, or live providers. If retrieval finds no stored support, it deterministically responds: `That information is unavailable in the knowledge base.`

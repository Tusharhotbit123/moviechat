# Knowledge ingestion

MovieChat imports a UTF-8 CSV list of movies, resolves each title to an English
Wikipedia film article, and stores both structured catalog data and searchable
knowledge chunks.

## CSV format

```csv
title,year,imdb_id
Arrival,2016,tt2543164
The Conversation,1974,
```

- `title` and `year` are required.
- `imdb_id` is optional and only helps disambiguate Wikipedia results.
- The maximum upload size is 10 MB.

Upload the file from the admin dashboard or send it as multipart form data to:

```text
POST /api/v1/admin/etl/import
```

The route requires an `ADMIN` or `SUPER_ADMIN` access token.

## Processing flow

```text
CSV upload
  → validate rows
  → resolve Wikipedia article
  → fetch and parse article
  → normalize movie metadata
  → create section chunks
  → create embeddings
  → save catalog and PGVector data
```

The worker processes rows sequentially and checkpoints successful movies. A
re-upload resumes safely: unchanged Wikipedia revisions and embeddings are
skipped, while failed rows can be retried without duplicating completed data.

Each movie update writes its catalog relationships and knowledge chunks
atomically. People, genres, and awards are reused rather than duplicated.

## Requirements

1. Apply Prisma migrations.
2. Run the BullMQ worker.
3. Configure `MEDIAWIKI_*` values in `.env`.
4. Set `MEDIAWIKI_USER_AGENT` to an application name and monitored contact.

For an older database containing Wikipedia chunks created before the normalized
catalog, run:

```bash
pnpm catalog:backfill
```

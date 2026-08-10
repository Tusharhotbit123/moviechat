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
POST /api/v1/admin/etl/jobs/start
```

The route requires an `ADMIN` or `SUPER_ADMIN` access token.

## Processing flow

```text
CSV upload
  → validate rows
  → WikipediaService
      → WikipediaIngestionService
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
Embedding generation occurs before the short database transaction.

## Job lifecycle

Every import has a persistent `IngestionJob` and structured
`IngestionJobLog` records. Progress, the current document, stage, failures,
elapsed time, and ETA are available from:

```text
GET /api/v1/admin/etl/jobs
GET /api/v1/admin/etl/jobs/:id
```

Pause, resume, and cancellation are cooperative. The worker finishes the
current document, reads the latest database control state, and then pauses or
stops. It never kills the worker process. Cancelling an import or deleting its
terminal job history does not delete knowledge that was already indexed.

```text
POST   /api/v1/admin/etl/jobs/:id/pause
POST   /api/v1/admin/etl/jobs/:id/resume
POST   /api/v1/admin/etl/jobs/:id/cancel
DELETE /api/v1/admin/etl/jobs/:id
```

If the worker receives a shutdown signal, it finishes the current document,
returns the job to `PENDING`, and lets BullMQ retry it on an available worker.

The worker reconciles persistent jobs with BullMQ at startup. Missing queue jobs
become `CANCELLED` when cancellation was requested, or `FAILED` otherwise.
Completed and failed BullMQ jobs are also reflected in PostgreSQL. A periodic
stale-job check repeats this recovery while the worker is running, so a worker
crash or Redis restart cannot leave an ingestion permanently blocking imports.

The recovery timing is configurable:

```dotenv
ETL_RECONCILE_INTERVAL_MS=120000
ETL_STALE_JOB_TIMEOUT_MS=300000
ETL_QUEUE_LINK_TIMEOUT_MS=30000
```

Persistent records and BullMQ jobs share the same deterministic ID. The
queue-link timeout protects the brief interval between committing the database
record and publishing the queue job.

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

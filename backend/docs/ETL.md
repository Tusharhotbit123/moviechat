# Dynamic ETL pipeline

The knowledge pipeline supports two ingestion paths:

1. CSV bootstrap imports from the admin panel.
2. Recurring and ad-hoc live TMDB synchronization through BullMQ.

## Worker topology

- `movie-sync` discovers titles from trending, popular, top-rated, upcoming, or live
  search results. It enriches every candidate with the TMDB details endpoint.
- `knowledge-etl` normalizes each title, cleans and chunks its content, creates
  embeddings, and atomically replaces its vector chunks.
- The stable identity `sourceType + sourceUri` means later API refreshes strengthen an
  existing document instead of creating retrieval duplicates.
- Live title jobs use one-hour BullMQ deduplication keys. Failed jobs use exponential
  backoff and scheduled runs are recorded in the `jobs` table.

## Configuration

```env
TMDB_API_TOKEN=your-v4-read-token
ETL_LIVE_SYNC_ENABLED=true
ETL_LIVE_SYNC_CRON=0 0 */6 * * *
ETL_LIVE_SYNC_PAGES=2
ETL_LIVE_SYNC_LANGUAGE=en-US
```

The default scheduler refreshes the discovery feed every six hours. BullMQ cron
patterns include seconds as the first field.

## Admin API

All routes require an `ADMIN` or `SUPER_ADMIN` access token.

- `POST /api/v1/admin/etl/live-sync` starts a feed refresh:
  `{ "mode": "feed", "pages": 2 }`
- `POST /api/v1/admin/etl/live-sync` performs live search ingestion:
  `{ "mode": "search", "query": "science fiction", "pages": 2 }`
- `GET /api/v1/admin/etl/schedulers` lists configured schedules.
- `PUT /api/v1/admin/etl/schedulers/tmdb` updates the schedule:
  `{ "pattern": "0 0 */4 * * *", "pages": 3 }`

## Starting the pipeline

Apply the stable-document migration before starting the worker:

```bash
pnpm prisma:deploy
pnpm worker
```

The worker upserts the scheduler at startup, so multiple deployments do not create
duplicate schedules.

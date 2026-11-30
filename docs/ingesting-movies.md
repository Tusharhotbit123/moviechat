# Ingesting Movies

How to load movies into MovieChat's knowledge base from Wikipedia, for example the 100 test movies in [`test-cases/movies.csv`](test-cases/movies.csv).

Ingestion reads each movie's English Wikipedia article and then:
1. **finds the article** from the title and year;
2. **extracts** the infobox and the article sections;
3. **fills the catalog** (`movies`, people, genres, awards);
4. **chunks** the sections (without reference lists or poster fields);
5. **embeds** the chunks for search.

It runs as a background job in the worker.

## 1. Before you start

| What | How |
| --- | --- |
| Backend API + worker running | `cd backend && pnpm dev` (starts Postgres and Redis in Docker, applies migrations, runs the API on :4000 and the ingestion worker) |
| Admin app running | `cd admin && pnpm dev` → http://localhost:3001 |
| An admin account | `cd backend && pnpm seed:admin` (uses `ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD` from `backend/.env`) |
| Local models downloaded | `cd backend && pnpm download-models` (the embedding model must exist under `backend/models/`) |
| A backup (recommended) | `docker exec moviechat-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > backend/storage/backups/before-ingest.dump` |

## 2. The upload file

A CSV with a header row and one movie per line:

```csv
title,year,imdb_id
Inception,2010,
Dune,1984,
Dune,2021,
```

- `title` and `year` are required. The **year matters**: it picks the right article for remakes and shared titles, and it's used as the release year if the article's date can't be read.
- `imdb_id` is optional (`tt` followed by digits).
- Header names are matched loosely (`Title`, `Release Year`, `IMDb ID` all work), and other column names can be mapped in the upload screen.
- Limit: 10 MB, `.csv` only.

## 3. Upload

**Admin app (easiest):**
1. Open http://localhost:3001 and sign in with the admin account.
2. Go to **Ingestion**.
3. Choose the CSV. The page checks it and previews the rows before uploading.
4. Start the job and follow its progress. You can pause, resume or cancel it there.

**API (for scripts):** `POST /api/v1/admin/etl/jobs/start` as `multipart/form-data` with the file in the `file` field, authenticated as an admin (Bearer token from `POST /api/v1/auth/login`). Follow the job with `GET /api/v1/admin/etl/jobs/:id`.

## 4. Things to know

- **Unchanged articles are skipped.** If a movie was already ingested and its Wikipedia article hasn't changed since, the job skips it, and **its catalog row is not refreshed**. Known wrong values (for example *Aliens* stored as 1979, from an earlier CSV) won't fix themselves. To re-ingest a movie, delete its knowledge document first, or fix the row directly.
- **Re-chunking without re-fetching.** After changing the chunking code, run `cd backend && pnpm rechunk` to rebuild all chunks from what's already stored. It's idempotent and needs no Wikipedia access. Use `--dry-run` to preview the counts.
- **Rate limits.** The job throttles itself against Wikipedia (`MEDIAWIKI_*` settings in `.env`) and retries on errors, so 100 movies take a few minutes.
- **Wrong article.** If a title is ambiguous and the job picks the wrong article (it searches "title year film"), check the year in the CSV first; it's the main disambiguator.

## 5. Check the result

After the job finishes:

```sql
-- every movie arrived, with the right year
select title, release_year from movies order by title;

-- chunks were created for each
select m.title, count(*) from knowledge_chunks c
join knowledge_documents d on d.id = c.document_id
join movies m on m.id = d.movie_id group by 1 order by 2;
```

Then compare the catalog against the verified facts in `test-cases/ground-truth.json` (year, director, runtime) and run the retrieval eval (`cd backend && pnpm eval:retrieval`).

## 6. A knowledge base with only the test movies

Some test cases (filmographies, filters, counts) assume the knowledge base holds **exactly** the 100 test movies. For those, use a separate database:
1. Point `DATABASE_URL` at a new, empty database.
2. Run `pnpm prisma:deploy`.
3. Ingest `test-cases/movies.csv`.

Switch `DATABASE_URL` back afterwards.

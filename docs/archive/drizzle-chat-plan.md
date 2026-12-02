> **Superseded (2026-12-01):** Prisma is gone. Drizzle now owns the schema (`backend/drizzle/schema.ts`), the migrations (`backend/drizzle/migrations/`) and every query, chat and ingestion alike. The generator and Prisma-extension notes below are history.

# Chat path: raw SQL → Drizzle (on top of Prisma)

> **Deviations found while executing (2026-11-30):**
> - **Drizzle's Prisma extension (`drizzle-orm/prisma/pg`) won't work for us.** It sends every parameter through `$queryRawUnsafe` as `text`, so `uuid = text` fails on every ID comparison (the vector parameter has the same problem), and it has no transactions. We use Drizzle's standard **`node-postgres` (`pg`) driver** instead: a small pool on the same `DATABASE_URL`. Postgres infers parameter types and transactions work.
> - **No database migration** (step 3 is dropped). With real transactions, the two `SET LOCAL`s stay inside `db.transaction` around the vector search, exactly as before.
> - **Generator:** kept. It produces `src/generated/drizzle/schema.ts` from Prisma, but it skips the `Unsupported` vector column and types UUID columns as `text`. That's harmless with the `pg` driver (it only affects TS types). `knowledge_chunks` is hand-written inside `repositories/movie-chunks/movie-chunk.repository.ts` with a real `vector(384)` column.

## Context

The chat microservice still uses raw SQL (`$queryRaw` / `$executeRaw`) because Prisma 6 can't read, filter or order by the `Unsupported("vector(384)")` embedding column. The user wants the standard ORM approach for RAG, which is Drizzle's native pgvector support (`vector` column, `cosineDistance()`). This plan builds on the existing Prisma setup: one schema, one connection, Prisma migrations unchanged. It covers the **chat path only**; ingestion stays on Prisma for now.

`drizzle-orm@0.45.4` and `drizzle-prisma-generator@0.1.7` are already installed in `backend/`.

Raw SQL on the chat path today (everything else on the chat path already uses the Prisma client):
- `src/repositories/movie-chunks/movie-chunk.repository.ts`: `searchByEmbedding` (vector search wrapped in a `$transaction` with two `SET LOCAL`s) and `listByMovie`.
- `src/repositories/movie-metadata/movie-facts.repository.ts`: `related()` (CTE ranking by shared director and genres).

Out of scope: `replaceForDocument` (ingestion, stays raw Prisma), the `services/ingestion` / `services/knowledge` code, and the catalog repositories that already use the Prisma client.

## Approach

1. **Generate Drizzle tables from Prisma.** In `prisma/schema.prisma`, add:
   ```prisma
   generator drizzle {
     provider = "drizzle-prisma-generator"
     output   = "../src/generated/drizzle"
   }
   ```
   `pnpm prisma:generate` then writes `src/generated/drizzle/schema.ts`. That folder is already git-ignored and lint-ignored, and the Dockerfile runs `prisma:generate` before `build`. Check the output for `knowledge_chunks.embedding`.
   - **If the generator skipped `embedding`** (likely, since Prisma leaves `Unsupported` fields out of its datamodel): add one small hand-written table, `src/repositories/movie-chunks/movie-chunk.table.ts`, that defines `knowledge_chunks` with only the columns the chat path reads (`id`, `documentId`, `chunkIndex`, `content`, `metadata`, `embedding: vector({ dimensions: 384 })`). Use the generated tables for everything else (`knowledgeDocuments`, `movies`, `movieGenres`, `moviePeople`).

2. **Drizzle on the Prisma connection.** In `src/config/database.ts`, export `db = prisma.$extends(drizzle()).$drizzle` (from `drizzle-orm/prisma/pg`), next to the existing `prisma`. There's no second pool, so `connectDatabase`/`disconnectDatabase` stay as they are.

3. **Move the two `SET LOCAL`s to the database.** Drizzle's Prisma driver has no transactions, so add a Prisma migration (`prisma/migrations/00NN_vector_search_settings/migration.sql`):
   ```sql
   ALTER DATABASE CURRENT SET hnsw.iterative_scan = relaxed_order;
   ALTER DATABASE CURRENT SET plan_cache_mode = force_custom_plan;
   ```
   Same effect on every connection (iterative HNSW scan for the per-movie filter; custom plans, because the generic plan was about 6x slower). New connections pick it up, so the dev server needs a restart.

4. **Rewrite the three queries in Drizzle** (same results, same `MovieChunk` / `MovieFacts` shapes, same one-line signatures):
   - `searchByEmbedding(embedding, limit, movieId?)`: `db.select({...}).from(chunks).innerJoin(documents, eq(...)).where(and(eq(documents.status, 'READY'), sql\`${chunks.metadata}->>'embeddingModel' = ${fingerprint}\`, movieId ? eq(documents.movieId, movieId) : undefined)).orderBy(cosineDistance(chunks.embedding, embedding)).limit(limit)`. The score is `1 - cosineDistance(...)`, and `sourceUri` uses `coalesce(metadata->>'sourceUrl', source_uri)`. Keep the final sort by score.
   - `listByMovie(movieId, limit, sections = [])`: the same select with score `0`, `where movieId = … and (no sections or metadata->>'section' in sections)`, `orderBy(chunks.chunkIndex)`.
   - `MovieFactsRepository.related(movieIds, limit)`: Drizzle query builder with `$with` CTEs for seed genres and directors, `leftJoin`s, `groupBy(movies.id)`, `having`, and `orderBy(3 * count(distinct director) + count(distinct genre) desc, title)`.
   - JSON `->>` lookups stay as small `sql` fragments inside the Drizzle query. That's normal Drizzle usage, not a raw query.

5. **Clean-up.** Drop the `Prisma` import from `movie-chunk.repository.ts` only if `replaceForDocument` no longer needs it (it does, so it stays). Run `pnpm format`. Keep the file style: no helpers, short type aliases, padded bodies, no comments in the chunk repository.

6. **Docs:** add a short line to `docs/pipeline/message-response-cycle.md` (chat-path DB access is Drizzle on the Prisma connection; vector search settings live in the database).

## Critical files

- `backend/prisma/schema.prisma`: add the generator block.
- `backend/prisma/migrations/00NN_vector_search_settings/migration.sql`: new.
- `backend/src/config/database.ts`: add `db`.
- `backend/src/repositories/movie-chunks/movie-chunk.repository.ts`: two queries.
- `backend/src/repositories/movie-chunks/movie-chunk.table.ts`: new, only if needed (see step 1).
- `backend/src/repositories/movie-metadata/movie-facts.repository.ts`: `related()`.

## Verification

1. `pnpm prisma:generate` → `src/generated/drizzle/schema.ts` exists; check whether it includes `embedding`.
2. `pnpm prisma:deploy` → the migration applies; `SHOW hnsw.iterative_scan` and `SHOW plan_cache_mode` in a new psql session return the new values.
3. `pnpm typecheck && pnpm lint` are clean.
4. **Same results as before:** a one-off script in `src/.tmp` (deleted afterwards) runs `RetrievalService.retrieve` for "How does Dangal end?", "Who voiced Remy in Ratatouille?" and "Compare Casablanca and Interstellar", and `MovieFactsRepository.related` for Inception. Compare chunk IDs and order against the current version (capture the baseline before editing).
5. **Speed:** time `searchByEmbedding` for one movie (should stay around 0.2 s, not 1 s+).
6. **Live:** restart `pnpm dev:api`, then send 3 `POST /api/v1/chat` requests (Inception director, Dangal ending, Casablanca vs Interstellar). Expect correct answers, and the Dangal question still triggers the `section="Plot"` request.
7. Ingestion is untouched: `persistence.service.ts` still calls `replaceForDocument` with Prisma `tx`.

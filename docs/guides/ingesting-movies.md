# Ingesting Movies

How to load movies into MovieChat's knowledge base from Wikipedia, for example the 100 test movies in [`test-cases/movies.csv`](../testing/test-cases/movies.csv).

Ingestion reads each movie's English Wikipedia article and then:
1. **finds the article** from the title and year;
2. **extracts** the infobox and the article sections;
3. **fills the catalog** (`movies`, people, genres, awards);
4. **chunks** the sections (without reference lists or poster fields);
5. **embeds** the chunks for search.

It runs inside the API: send the CSV to `POST /api/ingest` and it ingests in the background.

## 1. Before you start

| What | How |
| --- | --- |
| Database ready | `DATABASE_URL` in `backend/.env.local` points at PostgreSQL with PGVector, and `cd backend && pnpm db:migrate` has run |
| Local embedding model | The model files are under `backend/models/` (`MODEL_ROOT`, `LOCAL_EMBEDDING_MODEL`) |
| A backup (recommended) | `pg_dump -Fc "$DATABASE_URL" > before-ingest.dump` |

## 2. The CSV file

A CSV with a header row and one movie per line:

```csv
title,year,imdb_id
Inception,2010,
Dune,1984,
Dune,2021,
```

- `title` and `year` are required. The **year matters**: it picks the right article for remakes and shared titles, and it's used as the release year if the article's date can't be read.
- `imdb_id` is optional (`tt` followed by digits).
- Header names are matched loosely (`Title`, `Release Year`, `IMDb ID` all work).

## 3. Run it

With the API running (`cd backend && pnpm dev`):

```bash
curl -X POST http://localhost:4000/api/ingest \
  -H 'content-type: text/csv' --data-binary @docs/testing/test-cases/movies.csv
```

A bad CSV is rejected with `400` and every problem listed by row. Otherwise the API answers `202 { "status": "started", "movies": 100 }` right away and ingests in the background; the backend log shows a summary when it finishes, or `Ingestion failed`. Stopping the API stops the run; movies already saved stay saved. Limit: 10 MB.

## 4. Things to know

- **Unchanged articles are skipped**, but only when the article revision, the embedding model and the mapping version (`WikipediaMovieMapper.version`) all match. Raise the mapping version after changing how fields are read, and the next run re-processes every movie.
- **Wikidata fills the gaps.** Each film's Wikidata item supplies studios (`companies`) and themes (`subjects`). It also fills the release date, runtime, budget, box office, directors and cast when the infobox has nothing usable. Genres come from the article's first sentence, plus the broad genre each one implies (a heist film is also Crime, a space opera Science fiction, a romantic comedy Romance). Wikidata adds only the broad genres it states reliably and first sentences often leave out: War, Drama, Family, Biographical, Historical, Western and Documentary. It never adds War to a science fiction film, because there the war is fictional. Its other genres are used only when the first sentence names none.
- **Titles in two scripts** ("Солярис" over "Solaris") keep the line that matches the page title.
- **People are matched without accents**, so "Andy García" and "Andy Garcia" are one person (`people.name_key`).
- **Rate limits.** Ingestion throttles itself against Wikipedia (`MEDIAWIKI_*` settings in `.env.local`) and retries on errors, so 100 movies take a few minutes.
- **Wrong article.** If a title is ambiguous and the run picks the wrong article (it searches "title year film"), check the year in the CSV first; it's the main disambiguator.

## 5. Check the result

After the run finishes:

```sql
-- every movie arrived, with the right year
select title, release_year from movies order by title;

-- chunks were created for each
select m.title, count(*) from knowledge_chunks c
join knowledge_documents d on d.id = c.document_id
join movies m on m.id = d.movie_id group by 1 order by 2;
```

Then compare the catalog against the verified facts in `test-cases/ground-truth.json` (year, director, runtime).

## 6. A knowledge base with only the test movies

Some test cases (filmographies, filters, counts) assume the knowledge base holds **exactly** the 100 test movies. For those, use a separate database:
1. Point `DATABASE_URL` at a new, empty database.
2. Run `pnpm db:migrate`.
3. Ingest `test-cases/movies.csv`.

Switch `DATABASE_URL` back afterwards.

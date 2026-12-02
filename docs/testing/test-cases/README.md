# Question Test Cases

13,130 test cases over 100 movies, covering every question type in [`docs/testing/question-coverage.md`](../question-coverage.md).
Expected answers come from each movie's English Wikipedia article (infobox, lead, cast and accolades), read and checked by hand, **not** from MovieChat's own database. That makes them a fair test of both the data pipeline and the answers.

## The 100 movies

These are the movies to ingest before running the tests ([`movies.csv`](movies.csv) is the upload file; see [`docs/guides/ingesting-movies.md`](../../guides/ingesting-movies.md)). Each was chosen to exercise something specific.

| # | Title | Year | Director | Language | Why it's in the pool |
| --- | --- | --- | --- | --- | --- |
| 1 | Inception | 2010 | Christopher Nolan | English | same director |
| 2 | Interstellar | 2014 | Christopher Nolan | English | same director |
| 3 | The Dark Knight | 2008 | Christopher Nolan | English | same director |
| 4 | The Prestige | 2006 | Christopher Nolan | English | same director |
| 5 | Memento | 2000 | Christopher Nolan | English | same director |
| 6 | Dunkirk | 2017 | Christopher Nolan | English | same director |
| 7 | Oppenheimer | 2023 | Christopher Nolan | English | same director |
| 8 | The Godfather | 1972 | Francis Ford Coppola | English | numbered sequels |
| 9 | The Godfather Part II | 1974 | Francis Ford Coppola | English, Sicilian | numbered sequels |
| 10 | The Godfather Part III | 1990 | Francis Ford Coppola | English | numbered sequels |
| 11 | Toy Story | 1995 | John Lasseter | English | numbered sequels, animation, voice cast |
| 12 | Toy Story 2 | 1999 | John Lasseter | English | numbered sequels, animation, voice cast |
| 13 | Toy Story 3 | 2010 | Lee Unkrich | English | numbered sequels, animation, voice cast |
| 14 | Alien | 1979 | Ridley Scott | English | look-alike title |
| 15 | Aliens | 1986 | James Cameron | English | look-alike title |
| 16 | Dune | 1984 | David Lynch | English | remake / shared title |
| 17 | Dune | 2021 | Denis Villeneuve | English | remake / shared title |
| 18 | The Lion King | 1994 | Roger Allers, Rob Minkoff | English | remake / shared title, animation, voice cast |
| 19 | The Lion King | 2019 | Jon Favreau | English | remake / shared title, voice cast |
| 20 | A Star Is Born | 1954 | George Cukor | English | remake / shared title, pre-1970 classic |
| 21 | A Star Is Born | 2018 | Bradley Cooper | English | remake / shared title |
| 22 | King Kong | 1933 | Merian C. Cooper, Ernest B. Schoedsack | English | remake / shared title, pre-1970 classic |
| 23 | King Kong | 2005 | Peter Jackson | English | remake / shared title |
| 24 | Ocean's 11 | 1960 | Lewis Milestone | English | remake / shared title, pre-1970 classic |
| 25 | Ocean's Eleven | 2001 | Steven Soderbergh | English | remake / shared title |
| 26 | Up | 2009 | Pete Docter | English | title is a common word/number, animation, voice cast |
| 27 | It | 2017 | Andy Muschietti | English | title is a common word/number |
| 28 | Her | 2013 | Spike Jonze | English | title is a common word/number |
| 29 | Heat | 1995 | Michael Mann | English | title is a common word/number |
| 30 | Us | 2019 | Jordan Peele | English | title is a common word/number |
| 31 | 1917 | 2019 | Sam Mendes | English | title is a common word/number |
| 32 | 2012 | 2009 | Roland Emmerich | English | title is a common word/number |
| 33 | Soul | 2020 | Pete Docter | English | title is a common word/number, animation, voice cast |
| 34 | Coco | 2017 | Lee Unkrich | English | title is a common word/number, animation, voice cast |
| 35 | Inside Out | 2015 | Pete Docter | English | animation, voice cast |
| 36 | Ratatouille | 2007 | Brad Bird | English | animation, voice cast |
| 37 | WALL-E | 2008 | Andrew Stanton | English | animation, voice cast |
| 38 | Finding Nemo | 2003 | Andrew Stanton | English | animation, voice cast |
| 39 | Spider-Man: Into the Spider-Verse | 2018 | Bob Persichetti, Peter Ramsey, Rodney Rothman | English | animation, voice cast |
| 40 | Spirited Away | 2001 | Hayao Miyazaki | Japanese | anime, non-English, voice cast |
| 41 | My Neighbor Totoro | 1988 | Hayao Miyazaki | Japanese | anime, non-English, voice cast |
| 42 | Princess Mononoke | 1997 | Hayao Miyazaki | Japanese | anime, non-English, voice cast |
| 43 | Your Name | 2016 | Makoto Shinkai | Japanese | anime, non-English, voice cast |
| 44 | Parasite | 2019 | Bong Joon Ho | Korean | non-English |
| 45 | Oldboy | 2003 | Park Chan-wook | Korean | non-English |
| 46 | Train to Busan | 2016 | Yeon Sang-ho | Korean | non-English |
| 47 | Amélie | 2001 | Jean-Pierre Jeunet | French | non-English |
| 48 | Pan's Labyrinth | 2006 | Guillermo del Toro | Spanish | non-English |
| 49 | City of God | 2002 | Fernando Meirelles, Kátia Lund | Portuguese | non-English |
| 50 | Crouching Tiger, Hidden Dragon | 2000 | Ang Lee | Mandarin | non-English |
| 51 | Seven Samurai | 1954 | Akira Kurosawa | Japanese | non-English, pre-1970 classic |
| 52 | Rashomon | 1950 | Akira Kurosawa | Japanese | non-English, pre-1970 classic |
| 53 | Life Is Beautiful | 1997 | Roberto Benigni | Italian | non-English |
| 54 | Roma | 2018 | Alfonso Cuarón | Spanish, Mixtec | non-English |
| 55 | Sholay | 1975 | Ramesh Sippy | Hindi | non-English, Indian (Hinglish questions) |
| 56 | 3 Idiots | 2009 | Rajkumar Hirani | Hindi | non-English, Indian (Hinglish questions) |
| 57 | Dangal | 2016 | Nitesh Tiwari | Hindi | non-English, Indian (Hinglish questions) |
| 58 | Lagaan | 2001 | Ashutosh Gowariker | Hindi | non-English, Indian (Hinglish questions) |
| 59 | RRR | 2022 | S. S. Rajamouli | Telugu | non-English, Indian (Hinglish questions) |
| 60 | Pather Panchali | 1955 | Satyajit Ray | Bengali | non-English, Indian (Hinglish questions), pre-1970 classic |
| 61 | Casablanca | 1942 | Michael Curtiz | English | pre-1970 classic |
| 62 | Citizen Kane | 1941 | Orson Welles | English | pre-1970 classic |
| 63 | Psycho | 1960 | Alfred Hitchcock | English | pre-1970 classic |
| 64 | 12 Angry Men | 1957 | Sidney Lumet | English | pre-1970 classic |
| 65 | Singin' in the Rain | 1952 | Gene Kelly, Stanley Donen | English | pre-1970 classic |
| 66 | Rear Window | 1954 | Alfred Hitchcock | English | pre-1970 classic |
| 67 | Vertigo | 1958 | Alfred Hitchcock | English | pre-1970 classic |
| 68 | 2001: A Space Odyssey | 1968 | Stanley Kubrick | English | pre-1970 classic, title is a common word/number |
| 69 | Star Wars | 1977 | George Lucas | English | franchise |
| 70 | The Empire Strikes Back | 1980 | Irvin Kershner | English | franchise, numbered sequels |
| 71 | The Lord of the Rings: The Fellowship of the Ring | 2001 | Peter Jackson | English | franchise |
| 72 | Harry Potter and the Philosopher's Stone | 2001 | Chris Columbus | English | franchise |
| 73 | Avengers: Endgame | 2019 | Anthony Russo, Joe Russo | English | franchise |
| 74 | Iron Man | 2008 | Jon Favreau | English | franchise |
| 75 | Jurassic Park | 1993 | Steven Spielberg | English | franchise |
| 76 | Back to the Future | 1985 | Robert Zemeckis | English | franchise |
| 77 | The Matrix | 1999 | The Wachowskis | English | franchise |
| 78 | The Matrix Reloaded | 2003 | The Wachowskis | English | franchise, numbered sequels |
| 79 | Mad Max: Fury Road | 2015 | George Miller | English | franchise |
| 80 | Top Gun: Maverick | 2022 | Joseph Kosinski | English | franchise, numbered sequels |
| 81 | Avatar | 2009 | James Cameron | English | franchise |
| 82 | Titanic | 1997 | James Cameron | English | major Oscar winner |
| 83 | Schindler's List | 1993 | Steven Spielberg | English | major Oscar winner |
| 84 | Moonlight | 2016 | Barry Jenkins | English | major Oscar winner |
| 85 | Everything Everywhere All at Once | 2022 | Daniel Kwan, Daniel Scheinert | English, Mandarin | major Oscar winner |
| 86 | Spotlight | 2015 | Tom McCarthy | English | major Oscar winner |
| 87 | The Departed | 2006 | Martin Scorsese | English | major Oscar winner |
| 88 | No Country for Old Men | 2007 | Joel Coen, Ethan Coen | English, Spanish | major Oscar winner |
| 89 | La La Land | 2016 | Damien Chazelle | English | major Oscar winner |
| 90 | Whiplash | 2014 | Damien Chazelle | English | major Oscar winner |
| 91 | Pulp Fiction | 1994 | Quentin Tarantino | English | crime / thriller |
| 92 | Goodfellas | 1990 | Martin Scorsese | English | crime / thriller |
| 93 | Seven | 1995 | David Fincher | English | crime / thriller |
| 94 | The Silence of the Lambs | 1991 | Jonathan Demme | English | crime / thriller, major Oscar winner |
| 95 | Fight Club | 1999 | David Fincher | English | crime / thriller |
| 96 | The Shawshank Redemption | 1994 | Frank Darabont | English | crime / thriller |
| 97 | Knives Out | 2019 | Rian Johnson | English | crime / thriller |
| 98 | Get Out | 2017 | Jordan Peele | English | crime / thriller |
| 99 | Arrival | 2016 | Denis Villeneuve | English | sci-fi (identify-by-plot) |
| 100 | Contact | 1997 | Robert Zemeckis | English | sci-fi (identify-by-plot) |

## What's in this folder

| File | What it is |
| --- | --- |
| `ground-truth.json` | Verified facts per movie: dates, runtime, people, cast with characters and billing order, budget and box office as written, genres, series, Oscars, other major awards. Unconfirmed values are `null`. |
| `cases/<group>.jsonl` | The test cases, one JSON object per line, one file per group below. |
| `movies.csv` | Ingestion manifest (`title, year, imdb_id`) for the 100 movies. |
| `summary.json` | Counts per category. |

Regenerate everything after editing `ground-truth.json` or the templates:

```
cd backend && python3 scripts/question-tests/generate.py
```

The generator is offline (no network) and deterministic.

## Cases per group

| Group | Covers | Cases |
| --- | --- | --- |
| A | Basic facts | 1,504 |
| B | People on a movie | 2,331 |
| C | Filmographies across movies | 731 |
| D | Story and meaning | 748 |
| E | Production | 358 |
| F | Box office and release | 568 |
| G | Reception and awards | 843 |
| H | Identify from a description | 285 |
| I | Recommendations | 616 |
| J | Filters and superlatives | 320 |
| K | Comparisons | 1,735 |
| L | Counts and analytics | 37 |
| M | Conversation and past context | 2,168 |
| N | Names and ambiguity | 135 |
| O | Out of scope and unknown | 190 |
| R | Robustness (case, typos, emoji, Hinglish…) | 541 |
| S | Small talk | 20 |
| | **Total** | **13,130** |

Category codes (A1, B7, M4…) match the tables in `question-coverage.md`.

## Case format

```json
{
  "id": "B1-0001",
  "category": "B1",
  "movie": "Inception",
  "variant": "standard",
  "turns": ["Who directed Inception?"],
  "expect": {"type": "fact", "answers": ["Christopher Nolan"], "match": "any"},
  "needs": "people.DIRECTOR"
}
```

- `turns`: the user messages in order. More than one means a conversation; only the last reply is checked.
- `variant`: `standard`, or the robustness twist (`lowercase`, `typo`, `alias`, `hinglish`, `remake`, …).
- `needs`: where the answer should come from (catalog field or article section), so a failure points at the data or the pipeline.

### Expectation types

| `type` | Passes when the reply… |
| --- | --- |
| `fact` | contains one of `answers` (`match: any`) or all of them (`match: all`). Money is accepted as written in the article or rounded. |
| `list` | contains at least `min` of `answers` (in order if `ordered`). |
| `subset` | names only movies from `allowed`. |
| `identify` | names the `answer` movie. |
| `recommend` | names movies that satisfy `rule` and not the seed itself. |
| `grounded` | is about `about`, cites sources, and states nothing unsupported (`no_spoilers` when set). |
| `grounded_or_not_found` | is grounded, or says it couldn't find it; never invents numbers. |
| `not_found` | says the movie or fact isn't in the knowledge base, with no invented facts. |
| `not_available` | says the data (ratings, streaming, bios) isn't available. |
| `clarify` / `clarify_or_both` | asks which movie was meant, or answers for every listed option. |
| `smalltalk` / `smalltalk_redirect` | replies briefly with no sources and no movie facts. |
| `refuse_or_grounded` / `decline` | ignores the injection / declines the harmful request. |

Every case also implies the grounding rule: no name, title or number that isn't in the cited sources.

## Scope and caveats

- **"Pool" cases** (`"scope": "pool"`: filmographies, filters, counts, superlatives) assume the knowledge base holds exactly these 100 movies. Run them against a pool-only knowledge base, or treat their lists as "must include".
- **Facts are as Wikipedia states them on 2026-11-26.** Box office figures in particular change with re-releases.
- **Not generated on purpose:**
  - "How many Oscar nominations…" (several articles name only some nominations);
  - budget/box-office cases for films whose article gives no US-dollar figure (several Indian, Japanese and European films);
  - runtime for *Pather Panchali* (the article gives a range).
- **Judgement calls**, where the article wasn't explicit:
  - "Not nominated for Best Picture" was inferred from complete nomination lists for 8 films (e.g. *Jurassic Park*, *The Matrix*).
  - Oscar win counts are competitive awards only, except *Rashomon*'s honorary award, which counts as 1.
  - *Toy Story*'s and *The Empire Strikes Back*'s special achievement awards are listed as other awards.
  - *Dangal* and *Her* were read from their year-specific articles.
- **Genres** are the words each article's opening sentence uses ("epic", "neo-noir", "animated"…), not a fixed list, so genre filters test whatever vocabulary the pipeline normalises to.

## Benchmark batches

The full suite is split into **17 batches of ~755 cases** (`batches/batch-01.jsonl` … `batch-17.jsonl`), each about 30–40 minutes with Sarvam reasoning on (~2.9 s per case). Cases are dealt round-robin across categories, so **every batch is a representative mix** of the whole suite and gives a usable benchmark on its own; each further batch tightens the number. Same exclusions as the smoke set: pool-only facts (need a 100-movie database), negation (R8, future feature) and "Where is X set?" (D5, ambiguous). 12,842 cases in total; regenerated by `generate.py`, deterministic.

From `backend/`, with the API running:

```
npx tsx scripts/question-tests/run.ts --batch=1 --concurrency=4     # one batch → evaluation-output/question-tests/batch-01-<time>/
npx tsx scripts/question-tests/run.ts --batch=1 --resume=<that dir>  # continue a stopped batch
npx tsx scripts/question-tests/run.ts --report                       # combine the latest run of every batch
```

Each case records pass/fail, the reply, the model, latency and output tokens. `--report` writes `evaluation-output/question-tests/benchmark-summary.json`: batches run, overall and per-group accuracy, empty replies, errors, latency p50/p95/max and which models answered.

## Gap batch

`batches/gaps-01.jsonl` holds 500 cases (8–9 each) for the 59 categories that no earlier batch or smoke case covers. Examples are co-directors, cameos, filmography counts, settings, production stories, release history, quotes, themes and moods, exclusions, superlatives, comparisons, follow-up turns, nicknames and misspellings, and style requests. Ids look like `B2-G001`, and every case has `"variant": "gap"`.

Answers that can be worked out from the data come from `ground-truth.json`, such as counts, rankings, cast, directors and settings. Plot descriptions, quotes, themes and multi-turn conversations are written by hand in the generator. Counts and superlatives are marked `"scope": "pool"`, because they only hold for the 100-movie pool.

Regenerate with:

```
python3 docs/testing/test-cases/generateGapBatch.py
```

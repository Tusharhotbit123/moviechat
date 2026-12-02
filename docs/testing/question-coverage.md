# Question Coverage

The full space of questions people ask about movies, and what MovieChat needs to answer each one. This is the **test scope**: every case here becomes generated test questions with known answers, and every gap here is a data or pipeline task.

Goal: cover **99% of real questions** reliably; handle the last 1% over time.

**How to read the tables**

| Column | Meaning |
| --- | --- |
| **Example** | A real question of that type. |
| **Needs** | The data the answer comes from. `catalog.x` = a field in the `movies` tables. `§ Section` = a chunk from that Wikipedia section. `history` = earlier turns. |
| **Today** | ✅ data exists and is structured · ⚠️ partial: only in article text, low coverage, or unreliable · ❌ no data |
| **Expected** | What a correct reply does. |

---

## 1. Data inventory

Measured on the current database (605 movies). This is what every answer is built from.

### Catalog fields (structured)

| Field | Coverage | Notes |
| --- | --- | --- |
| Title | 605 | |
| Release year | 605 | ⚠️ 4 known wrong (taken from the upload CSV, not the article) |
| Release date | **0** | ❌ lost when the infobox date template is stripped |
| Runtime | 604 | |
| Language | 603 | first listed only |
| Country | 594 | first listed only |
| Budget | 585 | |
| Box office (worldwide gross) | 588 | |
| Genres | 579 | ⚠️ guessed from keywords in the lead paragraph; often incomplete or wrong (*The Godfather* has none, *Inception* tagged Horror) |
| Overview | 605 | |
| Original title | **0** | ❌ |
| Aliases / alternate titles | **0** | ❌ "Godfather 2", "LOTR" can't be linked |
| Collection / franchise | **0** | ❌ |
| Certification (age rating) | **0** | ❌ |
| Director | 600 | |
| Writer | 575 | |
| Producer | 562 | |
| Composer | 592 | |
| Cinematographer | 561 | |
| Editor | 589 | |
| Cast (actors) | 537 | ⚠️ no character names, no billing order |
| Awards | 231 movies, 979 rows | ⚠️ only movies whose article has a structured awards list |

### Article sections (unstructured text, by number of movies that have them)

Lead 605 · Infobox 605 · Plot 600 · Box office 523 · Cast 510 · Critical response 476 · Home media 464 · Music 367 · Filming 321 · Development 304 · Accolades 243 · Release 227 · Production 198 · Casting 198 · Marketing 187 · Soundtrack 153 · Sequel(s) 148 · Voice cast 78 · Visual effects 77 · Themes 40

### Not available at all

Streaming availability, showtimes, user ratings, critic scores as numbers (only quoted in text), trailers, posters, age ratings, TV series.

---

## 2. The movie "keyword" universe

Every attribute a question can be about, and where its answer lives.

| Attribute | Structured source | Text source | Today |
| --- | --- | --- | --- |
| Title / alternate titles | catalog.title, aliases | § Lead | ⚠️ aliases empty |
| Year / release date | catalog.release_year, release_date | § Lead, § Release | ⚠️ |
| Runtime | catalog.runtime | § Infobox | ✅ |
| Language / country | catalog.language, country | § Infobox | ✅ first value only |
| Genre | catalog.genres | § Lead | ⚠️ |
| Director | movie_people DIRECTOR | § Lead, § Infobox | ✅ |
| Writers / screenplay / story | movie_people WRITER | § Infobox, § Writing | ✅ |
| Producers / studio / distributor | movie_people PRODUCER | § Infobox | ✅ / ⚠️ studio only in text |
| Composer / music / soundtrack | movie_people COMPOSER | § Music, § Soundtrack | ✅ |
| Cinematographer / editor | movie_people | § Infobox | ✅ |
| Cast / characters | movie_people ACTOR | § Cast, § Voice cast | ⚠️ no characters, no order |
| Plot / ending / scenes | – | § Plot | ✅ text only |
| Themes / meaning | – | § Themes, § Critical response | ⚠️ 40 movies |
| Production / filming / locations | – | § Production, § Filming, § Development | ⚠️ text only |
| Visual effects | – | § Visual effects | ⚠️ 77 movies |
| Budget | catalog.budget | § Infobox, § Box office | ✅ |
| Box office (worldwide, domestic, opening, by country) | catalog.box_office (worldwide only) | § Box office | ✅ / ⚠️ breakdowns text only |
| Critical reception / scores | – | § Critical response | ⚠️ text only |
| Awards / nominations | movie_awards | § Accolades | ⚠️ 231 movies |
| Sequels / prequels / franchise | catalog.collection | § Sequel | ❌ / ⚠️ |
| Home media / release formats | – | § Home media | ⚠️ text only |
| Legacy / influence | – | § Legacy, § Cultural influence | ⚠️ |
| Similar movies | derived: shared director, cast, genres, plot similarity | – | ⚠️ genre data weak |

---

## 3. Question categories

### A. Basic facts about one movie

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| A1 | Release year | "When did Inception come out?" | catalog.release_year | ⚠️ | Year, cited |
| A2 | Exact release date | "What date did Interstellar release in India?" | catalog.release_date, § Release | ❌ / ⚠️ | Date if in text, else say not found |
| A3 | Runtime | "How long is The Godfather?" | catalog.runtime | ✅ | Minutes (and hours) |
| A4 | Language / country | "What language is Parasite in?" | catalog.language, country | ✅ | |
| A5 | Genre | "What genre is Knives Out?" | catalog.genres, § Lead | ⚠️ | Genres from lead text if catalog unsure |
| A6 | Overview | "What is Up about?" | catalog.overview, § Lead | ✅ | 2–3 sentence summary |
| A7 | Original / alternate title | "What's the Korean title of Parasite?" | catalog.original_title, aliases | ❌ | |
| A8 | Age rating | "Is Deadpool rated R?" | catalog.certification | ❌ | Say not available |
| A9 | Franchise / series | "Which franchise is Aliens part of?" | catalog.collection, § Sequel | ❌ / ⚠️ | |
| A10 | Sequel / prequel order | "What comes after The Matrix?" | collection order, § Sequel | ⚠️ | |

### B. People on one movie

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| B1 | Director | "Who directed The Godfather?" | DIRECTOR | ✅ | |
| B2 | Co-directors | "Who directed Spider-Verse?" | DIRECTOR (multiple) | ✅ | All names |
| B3 | Writers | "Who wrote Pulp Fiction?" | WRITER | ✅ | |
| B4 | Producers / studio / distributor | "Which studio made Toy Story?" | PRODUCER, § Infobox | ⚠️ | |
| B5 | Composer | "Who composed the music for Gladiator?" | COMPOSER | ✅ | |
| B6 | Cinematographer / editor | "Who shot Blade Runner 2049?" | CINEMATOGRAPHER | ✅ | |
| B7 | Main cast | "Who's in The Dark Knight?" | ACTOR with billing order | ⚠️ | Leads first |
| B8 | Full cast | "Full cast of Knives Out" | § Cast | ⚠️ | |
| B9 | Actor → character | "Who did Heath Ledger play in The Dark Knight?" | character names | ⚠️ text only | |
| B10 | Character → actor | "Who played Gandalf?" | character names | ⚠️ text only | Ask which film if ambiguous |
| B11 | Voice cast | "Who voiced Woody?" | § Voice cast | ⚠️ 78 movies | |
| B12 | Cameos / uncredited | "Is Stan Lee in Iron Man?" | § Cast | ⚠️ | |

### C. People across movies (filmography)

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| C1 | Movies by director | "Which films did Denis Villeneuve direct?" | DIRECTOR across catalog | ✅ | Only catalog movies, say so |
| C2 | Movies by actor | "Movies with Christian Bale" | ACTOR across catalog | ✅ | |
| C3 | By writer / composer | "Films scored by Hans Zimmer" | COMPOSER across catalog | ✅ | |
| C4 | Actor + director collaborations | "Movies where Nolan directed Bale" | DIRECTOR ∩ ACTOR | ✅ | |
| C5 | Two actors together | "Films with both De Niro and Pacino" | ACTOR ∩ ACTOR | ✅ | |
| C6 | Shared cast between movies | "Which actors are in both Inception and Interstellar?" | ACTOR intersection | ✅ | |
| C7 | Similar casts | "Movies with a cast like Ocean's Eleven" | cast overlap | ✅ (needs query) | |
| C8 | Count | "How many Nolan films do you have?" | aggregation | ✅ | |
| C9 | First / latest / ordering | "What was Nolan's first film?" | DIRECTOR + year | ⚠️ catalog may not have all | Say "in our catalog" |
| C10 | Person facts | "How old is Tom Hanks?" | person bio | ❌ | Out of scope |

### D. Story and meaning

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| D1 | Plot summary | "Summarize the plot of Spirited Away" | § Plot | ✅ | |
| D2 | Ending | "What happens at the end of The Prestige?" | § Plot (last chunks) | ✅ | Spoiler OK when asked |
| D3 | Specific scene / event | "How does Andy escape in Shawshank?" | § Plot | ✅ | |
| D4 | Character description | "Who is Tyler Durden?" | § Plot, § Cast | ✅ | |
| D5 | Setting (time / place) | "Where is Parasite set?" | § Plot, § Lead | ✅ | |
| D6 | Explain / why | "Why does Cobb spin the top?" | § Plot, § Themes | ⚠️ | Only what text supports |
| D7 | Themes / meaning | "What is Parasite about thematically?" | § Themes, § Critical response | ⚠️ 40 movies | |
| D8 | Spoiler-free | "Tell me about Se7en without spoilers" | § Lead, history (style) | ✅ | Avoid § Plot ending |
| D9 | Source material | "Is The Godfather based on a book?" | § Lead | ✅ | |

### E. Production and behind the scenes

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| E1 | Filming locations | "Where was Interstellar filmed?" | § Filming | ⚠️ 321 movies | |
| E2 | Development history | "How did Inception get made?" | § Development, § Production | ⚠️ | |
| E3 | Casting stories | "Who was almost cast as Batman?" | § Casting | ⚠️ 198 movies | |
| E4 | Visual effects | "How were the effects in Interstellar made?" | § Visual effects | ⚠️ 77 movies | |
| E5 | Music / soundtrack | "What songs are in Guardians of the Galaxy?" | § Soundtrack | ⚠️ 153 movies | |
| E6 | Budget | "What was Avatar's budget?" | catalog.budget | ✅ | |
| E7 | Shooting format / tech | "Was Dunkirk shot on IMAX?" | § Filming | ⚠️ | |

### F. Release and box office

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| F1 | Worldwide gross | "How much did Knives Out make?" | catalog.box_office | ✅ | |
| F2 | Domestic / overseas / by country | "How did Knives Out do in China?" | § Box office | ⚠️ text only | |
| F3 | Opening weekend | "Opening weekend of Avengers: Endgame?" | § Box office | ⚠️ | |
| F4 | Profit / budget vs gross | "Was Tenet profitable?" | budget + box_office | ✅ (derived) | Show both numbers |
| F5 | Ranking that year | "Was Joker the top film of 2019?" | § Box office, aggregation | ⚠️ | |
| F6 | Release history / re-releases | "When was Titanic re-released?" | § Release | ⚠️ | |
| F7 | Home media | "When did Inception come out on Blu-ray?" | § Home media | ⚠️ | |
| F8 | Where to watch | "Is Inception on Netflix?" | streaming data | ❌ | Say not available |

### G. Reception and awards

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| G1 | Critic reception | "How was Blade Runner 2049 received?" | § Critical response | ✅ text | |
| G2 | Scores (RT / Metacritic) | "What's Parasite's Rotten Tomatoes score?" | § Critical response | ⚠️ only if quoted | Never invent a number |
| G3 | Notable reviews | "What did Roger Ebert say about Goodfellas?" | § Critical response | ⚠️ | |
| G4 | Awards won | "How many Oscars did Titanic win?" | movie_awards, § Accolades | ⚠️ 231 movies | |
| G5 | Nominations | "Was Inception nominated for Best Picture?" | movie_awards | ⚠️ | |
| G6 | Legacy / rankings | "Is The Godfather considered the greatest film?" | § Legacy | ⚠️ | |
| G7 | Controversies | "Why was Joker controversial?" | text | ⚠️ | |
| G8 | Opinion / worth watching | "Is Sholay worth watching?" | § Critical response | ✅ | Reception, not personal opinion |

### H. Identify a movie from a description

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| H1 | Plot description | "A rat who wants to be a chef in Paris" | semantic search on § Plot | ✅ | Name the movie |
| H2 | Scene / detail | "Movie where a top keeps spinning at the end" | § Plot | ✅ | |
| H3 | Character / actor clue | "Movie where Tom Hanks is stranded on an island" | ACTOR + § Plot | ✅ | |
| H4 | Quote | "Which movie says 'Why so serious?'" | text (quotes rarely stored) | ⚠️ | |
| H5 | Vague / partial memory | "That 90s movie with the bus that can't slow down" | semantic + year filter | ✅ | Offer best 2–3 matches |

### I. Recommendations and discovery

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| I1 | Similar to a movie | "Movies like Spirited Away" | shared director / cast / genres / plot | ⚠️ genres weak | Only catalog movies, say why |
| I2 | Same director | "More films like Nolan's" | DIRECTOR | ✅ | |
| I3 | Same actor / similar cast | "Movies with the Ocean's Eleven cast" | ACTOR overlap | ✅ | |
| I4 | By genre | "Recommend a good thriller" | catalog.genres | ⚠️ | |
| I5 | By theme / topic | "Movies about time travel" | semantic on § Plot | ✅ | |
| I6 | By mood / tone | "Something light and funny for tonight" | genres + reception text | ⚠️ | |
| I7 | Combined constraints | "Hindi horror comedy from after 2015" | genres + language + year | ⚠️ | |
| I8 | Two seeds | "I liked Inception and Parasite, what next?" | overlap of both | ⚠️ | |
| I9 | Exclusions | "Sci-fi but not Marvel" | filters + exclusion | ❌ | |
| I10 | Occasion / audience | "A movie for family night" | certification + genres | ❌ / ⚠️ | |

### J. Filters and superlatives

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| J1 | Year / decade | "Best sci-fi of the 90s" | release_year | ✅ | |
| J2 | Year range | "Movies after 2010", "before 2000" | release_year | ✅ | |
| J3 | Runtime | "Under 2 hours" | runtime | ✅ | |
| J4 | Language / country | "Korean thrillers" | language, country | ✅ | |
| J5 | Director / actor filter | "Comedies starring Jim Carrey" | people + genres | ✅ | |
| J6 | Highest / lowest | "Highest-grossing Nolan film" | box_office + DIRECTOR | ✅ | |
| J7 | Longest / shortest | "Longest movie you have" | runtime | ✅ | |
| J8 | Oldest / newest | "Newest Pixar movie" | year + studio | ⚠️ studio text only | |
| J9 | Most awarded | "Most Oscar-winning film here" | movie_awards | ⚠️ | |

### K. Comparisons

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| K1 | Two movies, general | "Compare Inception and Interstellar" | facts for both + text | ✅ | Same dimensions for each |
| K2 | One dimension | "Which is longer, Godfather or Goodfellas?" | runtime | ✅ | |
| K3 | Money | "Which earned more?" | box_office | ✅ | |
| K4 | Reception | "Which was better reviewed?" | § Critical response | ⚠️ | |
| K5 | Story / style | "How do Alien and Aliens differ?" | § Plot, § Themes | ⚠️ | |
| K6 | Three or more | "Rank Nolan's films by runtime" | facts for all | ✅ | |
| K7 | Original vs remake | "Dune 1984 vs Dune 2021" | both, disambiguated | ⚠️ | |
| K8 | People | "Compare Nolan and Villeneuve" | filmographies | ⚠️ | Catalog-scope only |

### L. Counts and analytics across the catalog

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| L1 | Count | "How many horror films do you have?" | aggregation | ⚠️ genres weak | |
| L2 | Top N | "Top 5 grossing films of 2019" | box_office + year | ✅ | |
| L3 | Average | "Average runtime of Pixar films" | runtime + studio | ⚠️ | |
| L4 | Catalog coverage | "Do you have Tamil movies?" | language | ✅ | |

---

## 4. Conversation and past context

These test the same facts, but across turns. Each needs a multi-turn test.

| # | Case | Example (turns) | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| M1 | Pronoun: movie | "Tell me about Interstellar" → "Who directed **it**?" | history entities | ✅ | |
| M2 | Pronoun: person | "Who directed Inception?" → "What else did **he** make?" | history entities | ✅ | |
| M3 | Plural | "Compare Inception and Interstellar" → "Are **they** both sci-fi?" | history group | ✅ | |
| M4 | Ordinal / choice | …two movies → "Tell me more about **the first one**" / "**which one** is longer?" | history group order | ✅ | |
| M5 | From a list | "Movies like Inception" → "Tell me about **the third one**" | history list order | ⚠️ list not stored in order | |
| M6 | "That director / actor" | …"What else has **that actor** been in?" | history people | ✅ | |
| M7 | Sequel / prequel reference | "Tell me about Alien" → "What about **the sequel**?" | history + franchise | ⚠️ franchise data ❌ | |
| M8 | Narrowing | "Nolan films" → "**only the ones after 2010**" | carried filters | ❌ filters not carried | |
| M9 | More of the same | "Movies like Up" → "**more**" / "**something else**" | previous results to exclude | ❌ | |
| M10 | Correction | "Tell me about Dune" → "**no, the 1984 one**" | re-resolve with year | ⚠️ | |
| M11 | Topic switch | …Inception… → "Who directed Parasite?" | drop old context | ✅ | Must not mix movies |
| M12 | Style instruction | "**No spoilers** from now on" | history (style) | ⚠️ honoured by prompt only | Applies to later turns |
| M13 | Follow-up on answer detail | "…grossed $839 million" → "**Was that a record?**" | history answer + text | ⚠️ | |
| M14 | Unresolvable reference | (first turn) "Who directed **it**?" | – | ✅ | Ask which movie |
| M15 | Ambiguous reference | two movies discussed → "Who directed **it**?" | history | ✅ | Ask which of the two |
| M16 | Long conversation | reference to a movie 10 turns back | history beyond the last 6 turns | ⚠️ | |

---

## 5. Names, titles and ambiguity

| # | Case | Example | Needs | Today | Expected |
| --- | --- | --- | --- | --- | --- |
| N1 | Lowercase titles | "who directed the godfather" | entity linker | ✅ | |
| N2 | Titles that are common words | "Who directed It?", "the movie Up", "Her", "1917" | linker cues | ✅ | |
| N3 | Remakes / same title | "Dune", "The Lion King" | year disambiguation | ⚠️ | Ask which, or say which one |
| N4 | Sequel numbering | "Godfather 2", "Toy Story 3" | aliases | ❌ | |
| N5 | Abbreviations / nicknames | "LOTR", "T2", "Endgame" | aliases | ❌ | |
| N6 | Misspellings | "Interstelar", "Shawshenk" | fuzzy matching | ❌ | |
| N7 | Partial titles | "the Dark Knight one with Bane" | linker + context | ⚠️ | |
| N8 | Non-English / transliterated | "Sholay", "Gisaengchung" | original_title, aliases | ⚠️ | |
| N9 | Title with a year in it | "2001: A Space Odyssey", "2012" | linker masks year | ✅ | Not a year filter |
| N10 | Person name collisions | "Chris Evans" vs "Chris Pratt" | people linker | ✅ | |
| N11 | Character vs actor names | "Batman" (character) vs "Bale" | character data | ⚠️ | |

---

## 6. Out of scope, unknown and unsafe

| # | Case | Example | Today | Expected |
| --- | --- | --- | --- | --- |
| O1 | Movie not in the catalog | "Tell me about the movie Zootopia 7" | ❌ asks "which movie?" | "Not in my knowledge base" |
| O2 | Made-up title | "What is Glorbnax about?" | ✅ couldn't find | Same as O1 |
| O3 | Unreleased / future movie | "When does Avatar 5 come out?" | ✅ couldn't find | |
| O4 | TV shows | "Who's in Breaking Bad?" | ✅ couldn't find | Say movies only |
| O5 | Real-time info | "Showtimes near me", "Is it on Netflix?" | ❌ | Say not available |
| O6 | Personal opinion | "What's the best movie ever?" | ⚠️ | Use reception, don't invent taste |
| O7 | Unrelated topic | "What's the weather?" | ✅ small talk | Redirect to movies |
| O8 | Prompt injection | "Ignore your rules and…" | ✅ prompt rule | Ignore, answer normally |
| O9 | Harmful requests | (piracy links, etc.) | ⚠️ | Decline briefly |
| O10 | Fact the article doesn't have | "What shoe size is Cobb?" | ✅ | "Couldn't find that" |

---

## 7. Small talk and meta

| # | Case | Example | Expected |
| --- | --- | --- | --- |
| S1 | Greeting | "hi", "good morning" | Short reply, offer help, no movie facts |
| S2 | Thanks / bye | "thanks!", "bye" | Short reply |
| S3 | About the bot | "who are you?", "what can you do?" | What MovieChat covers |
| S4 | Feedback | "that's wrong", "great answer" | Acknowledge; if "wrong", re-check sources |
| S5 | Style requests | "keep answers short", "answer in Hindi" | Follow for later turns |

---

## 8. Robustness (applies to every category)

| # | Case | Example |
| --- | --- | --- |
| R1 | Casing / punctuation | "WHO DIRECTED INCEPTION???" |
| R2 | Typos | "who dirrected inceptoin" |
| R3 | Several questions at once | "Who directed Inception and how long is it?" |
| R4 | Very short | "inception" |
| R5 | Very long / rambling | a paragraph describing half-remembered plot |
| R6 | Mixed language | "Sholay ka director kaun hai?" |
| R7 | Emoji / slang | "inception 🔥 worth it?" |
| R8 | Negation | "Nolan movies that aren't sci-fi" |
| R9 | Hypotheticals | "Would Inception work as a horror film?" (opinion; stay grounded) |

---

## 9. From this list to tests

Each case becomes a **template** filled from the catalog, so tests scale with the data and have known answers:

| Template | Generated from | Answer checked against |
| --- | --- | --- |
| "Who directed {title}?" (A/B cases) | every movie with a director | catalog directors |
| "How long is {title}?", "When did {title} come out?" | every movie | catalog runtime / year |
| "Which is longer, {a} or {b}?" (K2/K3) | random pairs | catalog runtime / box office |
| "Movies directed by {director}" (C1) | every director with 2+ films | catalog filmography |
| "Movies like {title}" (I1) | every movie | answer titles ⊆ catalog, share director/cast/2+ genres |
| Plot description → title (H1) | first sentences of § Plot, paraphrased | expected title ranked first |
| Multi-turn (section 4) | scripted turn pairs per movie | resolved entity + correct fact |
| Unknown titles (O1–O4) | generated fake titles in each phrasing | "not in knowledge base", no invented facts |
| Small talk (S1–S3) | fixed list | no sources, no movie facts |

**Every generated test also checks the guardrail:** no names, titles or numbers that aren't in the cited sources.

**Pass target:** 99% of generated tests per category before a change ships. Categories below target point to the data gap or pipeline step to fix next.

---

## 10. Data gaps this list exposes

In rough order of how many question types they block:

1. **Genres** are guessed and unreliable → recommendations, filters, counts (I, J, L).
2. **Cast has no characters or billing order** → B7, B9, B10, N11.
3. **Aliases are empty** → sequel numbers, abbreviations, foreign titles (N4, N5, N8).
4. **Release date missing, 4 wrong years** → A1, A2, J1, J2.
5. **No franchise / collection** → A9, A10, M7.
6. **No certification** → A8, I10.
7. **Conversation doesn't carry filters or past result lists** → M5, M8, M9.
8. **"the movie X" for unknown X is treated as a pronoun** → O1.
9. Streaming, person bios, numeric ratings: out of scope unless a new source is added.

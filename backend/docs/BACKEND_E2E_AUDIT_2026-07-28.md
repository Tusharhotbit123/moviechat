# MovieChat Backend End-to-End Audit

Date: 2026-07-28
Scope: Backend request lifecycle from capability routing through final answer generation
Change policy: Audit only. No production code was modified.

## Executive summary

MovieChat is **not production-ready**. The backend has a strong structural foundation and broad unit coverage, but several stage contracts disagree with one another. These disagreements cause correct signals to be lost between query understanding, planning, retrieval, and answer generation.

**Overall health score: 56/100**

The most serious risks are:

1. Grounding validates identifier existence, not factual support.
2. Unresolved pronoun questions can throw during planning instead of returning clarification.
3. Recommendation preferences such as mood and ending are parsed, then removed before catalog execution.
4. Standalone franchises are treated as movie facts and looked up as movies.
5. Discovery and franchise ranking route through a generic recommendation graph rather than franchise membership.
6. The evaluation quality gate passes despite 994 recorded stage failures and only 52.2% intent accuracy.

The system passed all 1,217 automated backend tests. This primarily demonstrates internal test consistency; it does not establish end-to-end answer quality.

## Audit method and evidence

- Read the complete orchestration, routing, context resolution, extraction, linking, semantic intent, IR, planner, knowledge routing, retrieval, recommendation, comparison, composition, grounding, cache, and catalog paths.
- Executed the full backend suite: **40 files and 1,217 tests passed**.
- Executed the existing benchmark: **645 benchmarks and 705 conversation turns**.
- Executed targeted deterministic pipeline probes for ambiguous, alias, typo, recommendation, franchise, mixed-intent, and unresolved-reference queries.
- Reviewed generated failure records and runtime logs.
- A live database/LLM smoke run was not possible in this sandbox because Docker daemon access was denied. The existing benchmark also does not run real retrieval or answer generation; that limitation materially reduces confidence in its latency, token, citation, hallucination, recommendation, and cache metrics.

Benchmark results:

| Metric | Result | Audit interpretation |
|---|---:|---|
| Overall benchmark score | 0.874 | Inflated by averaged and synthetic metrics |
| Intent accuracy | 0.522 | Unacceptable |
| Retrieval routing accuracy | 0.708 | Material routing gaps |
| Entity extraction/linking proxy | 0.726 | Material false positives and missing types |
| Conversation accuracy | 0.926 | Synthetic adapter; not full runtime |
| Alias resolution | 1.000 | Measures only covered dictionary cases |
| Franchise resolution | 0.933 | Does not validate downstream franchise execution |
| Recorded failures | 994 | Quality gate still passed |
| Evidence count | 0 | Retrieval was not executed |
| Prompt token reduction | 0 | Composer/LLM path was not executed |

## Pipeline health

| Stage | Score | Status | Principal concern |
|---|---:|---|---|
| Capability Router | 62/100 | At risk | Regex coverage gaps and single-capability mixed intent |
| Context Resolution | 55/100 | At risk | Clarification rewriting creates fake entities and can crash planning |
| Entity Extraction | 68/100 | At risk | Small static dictionary and title/person ambiguity |
| Entity Linking | 60/100 | At risk | Exact-title catalog lookup and synthetic fallback IDs |
| Semantic Intent | 52/100 | Critical | Phrase-order rules misclassify explanation, cast, box office, and mixed intent |
| MovieQueryIR | 56/100 | At risk | Non-movie entities are misplaced or omitted from execution targets |
| Planner | 63/100 | At risk | Invalid clarification contract and contradictory execution telemetry |
| Knowledge Router | 57/100 | At risk | Generic SEARCH_RESULTS routing and missing franchise/studio/person handling |
| Retrieval | 49/100 | Critical | Negative caching, pseudo-graph retrieval, exact lookup, sequential vector work |
| Answer Composer | 68/100 | At risk | Section filtering can remove required evidence; metadata is arbitrarily truncated |
| LLM/Grounding | 35/100 | Critical | No claim-to-evidence validation |
| Evaluation/QA | 43/100 | Critical | Synthetic adapter and permissive gate hide regressions |

## Top 25 highest-priority bugs

| # | Query or scenario | Expected | Actual | Stage / root cause | Severity | Confidence | Suggested fix |
|---:|---|---|---|---|---|---:|---|
| 1 | Any grounded factual answer with valid chunk IDs but unsupported prose | Reject unsupported claims | Passes grounding | Grounding only checks citation and movie ID membership; it never checks claim support | Critical | 0.99 | Validate every factual claim against cited evidence or use a grounded entailment check |
| 2 | `who directed it?` with no active movie | Ask which movie | Planning throws `Clarification logical plans cannot contain requirements` | CER rewrites to a sentence containing `directed`; semantic intent adds requirements to a clarification IR | Critical | 0.99 | Short-circuit clarification before extraction/semantic requirements, or compile a requirement-free clarification frame |
| 3 | `what about its budget?` with no active movie | Ask which movie | Extracts fake movie `Clarify`, then can fail planning | The synthetic clarification rewrite is fed back into entity extraction | Critical | 0.99 | Preserve the original query for extraction and represent unresolved references structurally |
| 4 | `Recommend something with a happy ending` | Enforce happy-ending constraint | Ending is parsed but dropped from the plan and recommendation metadata filter | Planner and Recommendation Engine whitelist excludes `ending`, `mood`, `theme` | High | 0.99 | Preserve supported recommendation constraints end to end and explicitly rank non-structured constraints |
| 5 | `Suggest a thriller under two hours` | Runtime `<120` | “two hours” is not parsed; only numeric hours are supported | Runtime regex only accepts digits | High | 0.99 | Parse number words and common duration phrases before constraint compilation |
| 6 | `I want a feel-good movie` | RECOMMENDATIONS with mood constraint | Router says RECOMMENDATIONS, semantic intent says DISCOVERY, no mood retained | Semantic recommendation trigger omits “I want”; mood vocabulary is absent | High | 0.99 | Expand deterministic recommendation phrasing and normalize mood constraints |
| 7 | `Something funny` | Recommendation or clarification | MOVIE_KNOWLEDGE → MOVIE_FACT with no entity | Unknown-default capability and no adjective-to-preference mapping | High | 0.99 | Route preference-only utterances to recommendations when movie context is implied |
| 8 | `X-Men` or `Harry Potter` | Franchise overview or clarification | Franchise becomes the primary “movie” fact entity; structured movie lookup fails | IR permits a franchise as a fact primary entity, but retrieval calls `findMovie` | High | 0.99 | Route standalone franchises to franchise graph/overview retrieval |
| 9 | `Harry Potter movies` / `HP films` | Franchise membership list | Generic recommendation graph, similar movies, genres, themes | SEARCH_RESULTS has one generic route; explicit franchise relationship is ignored | High | 0.99 | Prefer FRANCHISE graph when a franchise entity is present |
| 10 | `Rank the Harry Potter films best to worst` | Retrieve only franchise films and rank them | Catalog scan with popularity sort; franchise entity is absent from filters | Planner only carries movie entities into requested entities | High | 0.99 | Compile franchise relationship/filter into the physical plan before ranking |
| 11 | `Sort MCU movies by release date` | One MCU entity, collection filter, ascending release order | Duplicate franchise entities (`Marvel Cinematic Universe`, `Marvel`), catalog scan, sort constraint omitted | Overlapping alias tables plus planner ignores `constraints.sort` | High | 0.99 | Deduplicate canonical IDs and map explicit sort constraints into the semantic frame |
| 12 | `How much did Avatar make?` | BOX_OFFICE | HOW_QUESTION → UNKNOWN answer type → METADATA | Box-office detector requires the literal phrase “box office” | High | 0.98 | Add earnings/gross/revenue phrasing and property-first handling |
| 13 | `Explain the ending of Inception` | ENDING retrieval and ending prompt | EXPLANATION → UNKNOWN → METADATA | `explain` is checked before ending in task precedence; composer cannot infer ending from EXPLANATION | High | 0.99 | Prioritize explicit knowledge domain over surface question form |
| 14 | `Who played Neo?` | Character-to-actor lookup | `Neo` is extracted as a movie and sent to movie metadata lookup | No character pattern/linking path for “played” constructions | High | 0.99 | Extract CHARACTER plus `portrayed_by` relationship and retrieve cast graph |
| 15 | `Christopher Nolan movies` | Director filmography | Semantic constraint exists, but capability is MOVIE_KNOWLEDGE and knowledge route is recommendation graph | Capability router does not recognize person filmography discovery; Knowledge Router ignores director constraint for SEARCH_RESULTS | High | 0.98 | Recognize filmography queries and route via structured person relationship |
| 16 | `Warner Bros movies` | Studio filmography | Studio extracted, but catalog scan has no studio filter | Catalog schema/filter whitelist has no studio/production-company field | High | 0.99 | Add existing-schema-compatible studio filtering or declare the capability unsupported |
| 17 | `Dune vs Foundation and recommend one` | Compare both, then provide verdict | Router says COMPARISON but semantic intent becomes RECOMMENDATION because recommendation rule precedes comparison | Single-task precedence and route/semantic disagreement | High | 0.99 | Let capability constrain semantic classification or deterministically prioritize explicit comparison |
| 18 | `what about the sequel?` | Resolve sequel of active movie or clarify | With empty state it becomes a generic fact vector search; no relationship | CER does not recognize sequel/prequel follow-ups without pronouns | High | 0.98 | Add structural sequel/prequel follow-up detection and ambiguity handling |
| 19 | `The Dark Knight trilogy` | One canonical franchise entity | Extracts both franchise and movie; movie wins primary entity | Alias matches overlap and entity deduplication is text-based rather than span/canonical relationship based | Medium | 0.99 | Suppress contained alias spans or prioritize the longest canonical domain entity |
| 20 | Recommendation ranking | Constraints should dominate candidate eligibility | User-constraint weight is the lowest signal; unsupported constraints are dropped | Signal weights rank similarity/popularity above constraints | High | 0.99 | Apply constraints as eligibility gates, then rank remaining candidates |
| 21 | Recommendations sorted by popularity/rating | Correct numeric order | Repository maps unsupported sort fields, including popularity/rating, to title | `orderField` defaults to `title` | High | 0.99 | Reject unsupported sorts or map them to actual persisted numeric fields |
| 22 | Repeated retrieval after a transient empty result | Retry missing section | Section is marked loaded even when no item was produced | `loadedSections` is updated unconditionally | High | 0.99 | Mark loaded only after successful retrieval; cache misses separately with short TTL |
| 23 | Catalog title alias or fuzzy entity | Resolve catalog row | `findMovie` requires case-insensitive exact title equality | Linking can produce canonical/fuzzy strings the catalog does not store exactly | High | 0.99 | Resolve through alias table/canonical ID first, then use ranked title candidates |
| 24 | Complex queries already seen before | Use cached plan before LLM work | Reasoning Planner runs before plan cache lookup | Cache is consulted after the expensive planning stage | Medium | 0.99 | Move cache lookup ahead of non-deterministic reasoning using stable pre-planner inputs |
| 25 | Evaluation CI | Fail on material regressions | Gate passes with 52.2% intent accuracy and 994 failures | Thresholds and aggregate score permit severe category failures; adapter fabricates zero hallucinations and perfect unsupported-claim behavior | Critical | 0.99 | Gate per critical metric/category and add a real orchestration adapter |

## Additional verified defects and risks

### Capability routing

- All unmatched input defaults to MOVIE_KNOWLEDGE at confidence 0.82. Unknown requests therefore trigger planning/retrieval rather than clarification or natural chat.
- `HP films` is semantically discovery but capability-routed as MOVIE_KNOWLEDGE because the router knows only selected canonical franchise spellings.
- Filmography queries (`Christopher Nolan movies`) and studio catalogs (`Warner Bros movies`) are not recognized as discovery.
- Mixed intent is represented by one capability and one semantic task. There is no deterministic policy for “compare and recommend,” “plot without spoilers,” or “list and explain.”
- Capability confidence is a hard-coded regex confidence, not calibrated against observed accuracy.

### Context and conversation

- “The second one” has no ordinal resolver. It becomes an entity-less fact request when context is missing and is not mapped to the second recommendation/comparison result when context exists.
- Fresh recommendation state expires after three turns and comparison state after four, regardless of intervening topic continuity.
- Clarification text is synthesized as normal user text and contaminates downstream extraction.
- Context switching is based mainly on the first extracted movie; franchises, people, and studios do not get equivalent topic-shift handling.
- Conversation state depends on the answer model returning valid movie IDs. A natural answer with omitted structured IDs loses recommendation memory even if titles are present in prose.
- Active movie selection for recommendations defaults to the first structured movie, which can unintentionally turn a list into singular context.
- Reset is handled both in routing/orchestration and CER, creating two reset semantics.

### Entity extraction and linking

- The alias dictionary contains only a small hand-written set of franchises, five movies, two studios, two directors, and two actors.
- No general catalog-derived alias index is used by deterministic extraction.
- `Marvel` exists in overlapping alias mechanisms and produced two MCU franchise candidates in a runtime probe.
- Fuzzy matching scans query n-grams against every hand-authored alias and has no ambiguity margin or candidate separation rule.
- Capitalized-phrase fallback can treat instruction words such as `Clarify` as movie titles.
- Character extraction is not implemented for common relationship language such as “played,” “portrayed,” or “character.”
- Studio relationships are represented as `produced_by`, conflating people and companies.
- Catalog failures silently produce stable-looking `domain:*` IDs, which downstream code may treat as resolved canonical IDs.

### Semantic intent and IR

- Task classification is order-dependent. Surface forms (`how`, `explain`, `recommend`) override more specific explicit domains.
- “1990s” decade constraints are not parsed.
- Runtime parsing does not support `90-minute`, `1.5 hours`, `two hours`, `feature-length`, or lower/upper ranges.
- Mood/theme vocabulary is mostly absent; only happy ending and family-friendly are explicitly parsed.
- LIST and COUNT are represented indirectly as DISCOVERY/constraints, making evaluation and downstream behavior inconsistent.
- Primary entity selection prefers movies and only permits another entity for FACT_LOOKUP. This drops franchises, people, and studios from many discovery operations.
- Secondary entities can include duplicate canonical concepts with different IDs.
- Relationship extraction does not produce explicit sequel, prequel, contains-film, portrays-character, or released-before relationships from common queries.

### Planner

- `QueryPlannerService.planIr` logs VECTOR_SEARCH operations for exact budget/director facts while Knowledge Router later performs structured retrieval. Operational telemetry therefore describes a plan that is not actually executed.
- The legacy LLM planner still allows a transient retry plus a malformed-response retry, potentially producing up to four calls, even though the hardened Reasoning Planner uses one call.
- Deterministic planner bypass metrics are inferred by the evaluation adapter from task names rather than collected from the real planner.
- Explicit user sort constraints are not compiled unless the task is recommendation/ranking, and the sort field is inferred from reasoning text.
- Clarification plans can violate LogicalPlan validation, as reproduced.
- The plan cache key includes a reasoning plan that has already been generated.

### Knowledge routing and retrieval

- `SEARCH_RESULTS` always maps to recommendation graph, similar movies, genres, and themes. It does not inspect whether the query is a franchise list, director filmography, studio catalog, year filter, or sort.
- The “graph” implementation is mostly repeated Recommendation Engine calls with filters; it is not a persisted relationship graph.
- Sequel and prequel ordering is inferred only through collection membership and cannot distinguish sequence direction.
- Structured facts use the movie Wikipedia URL as their source even when values came from the local catalog. This can misrepresent provenance.
- A structured profile caches the entire serialized movie record but section loading is tracked independently; stale or partial data can remain in the in-process map beyond the Redis TTL.
- Profile cache freshness is not checked against `lastUpdated` before reuse.
- Vector routes execute sequentially for each movie and each section.
- Person graph retrieval can issue up to eight recommendation/catalog queries per movie.
- Retrieval collects up to 24 evidence items before the composer caps them at five.
- Exact movie lookup has no alternate-title, year-disambiguation, or candidate-return path in this repository.
- The catalog serializer exposes no popularity, rating, themes, tone, keywords, characters, studios, or similarity data used by recommendation scoring.
- Recommendation graph cache keys differ by call site and do not consistently include catalog version or all ranking inputs.

### Answer composition and LLM response

- Grounding validity means only that returned identifiers exist. Unsupported claims with valid identifiers pass.
- Factual responses may include zero citations and still pass grounding.
- Recommendation answers with invalid IDs/citations retain the answer prose; only invalid arrays are stripped. Fabricated titles in prose are not removed.
- Structured answer parsing accepts only raw strict JSON. Markdown fences, harmless surrounding text, or a transient schema deviation cause generation failure.
- Evidence filtering compares requested section strings literally. Section aliases such as `director` versus `crew`, or `summary` versus `detailed_summary`, can remove useful evidence.
- Metadata compaction takes the first 14 object keys rather than selecting keys relevant to the answer type.
- Prompt budgeting estimates one token per four characters and is not model-tokenizer aware.
- Answer composition runs twice per factual request.
- The composer includes six recent full turns plus a summary; it does not enforce a separate conversation-token budget before the prompt budgeter begins dropping messages.
- Ending queries forcibly allow spoilers. This is reasonable when the user explicitly asks for the ending, but mixed requests such as “explain without spoilers” have no conflict policy.
- A retry occurs only when the model emits the exact normalized insufficient-evidence response. Other evasive or incomplete answers are not retried.

## Missing retrieval capabilities

1. Character-to-actor and actor-to-character lookup.
2. Persisted mood, tone, theme, and ending-type filters.
3. Studio/production-company catalogs.
4. Decade and flexible runtime-range filtering.
5. Real similarity retrieval using embeddings or persisted similarity edges.
6. Ordered sequel/prequel retrieval.
7. Franchise release and story chronology as separate concepts.
8. Alternate title/year disambiguation.
9. Exact quote retrieval with speaker attribution.
10. Soundtrack/composer/song structured retrieval.
11. Filming-location structured retrieval.
12. Ratings/popularity data usable by the actual ranking layer.
13. Fresh release/box-office provenance and freshness policy.
14. Evidence-level source attribution for structured metadata fields.

## Missing graph relationships

- `FRANCHISE_CONTAINS_MOVIE`
- `SEQUEL_OF`
- `PREQUEL_OF`
- `NEXT_IN_RELEASE_ORDER`
- `NEXT_IN_STORY_ORDER`
- `CHARACTER_PORTRAYED_BY`
- `MOVIE_FEATURES_CHARACTER`
- `PERSON_ACTED_IN`
- `PERSON_DIRECTED`
- `STUDIO_PRODUCED`
- `PART_OF_SHARED_UNIVERSE`
- `REMAKE_OF`
- `SPINOFF_OF`
- `BASED_ON`
- `SIMILAR_TO` with provenance/weight

## High-value missing aliases

The current dictionary should at minimum be expanded or catalog-derived for:

- `Star Wars`, `SW`, Skywalker Saga
- `Star Trek`, `ST`
- `DCU`, `DCEU`, DC movies
- `James Bond`, `Bond`, `007`
- `Fast & Furious`, Fast Saga, F&F
- `Mission Impossible`, `MI` without the word “movies”
- `Spider-Man`, Spider Man, Spiderman and installment variants
- `Planet of the Apes`
- `Jurassic Park` / Jurassic World
- `Indiana Jones`
- `Alien` / Aliens franchise
- `Terminator`
- `Toy Story`
- `The Matrix`
- `Pirates of the Caribbean`
- `The Hobbit`
- common localized/alternate titles
- initials for catalog people and studios, subject to ambiguity thresholds

## Prompt inefficiencies

1. Composer executes before and after prompt budgeting.
2. Up to 24 retrieved evidence items are converted before a five-item cap.
3. Conversation history and summary can duplicate the same information.
4. Structured movie rows may carry large unrelated fields before arbitrary compaction.
5. Knowledge profiles duplicate metadata in both `movie` and `metadata`.
6. Retry prompts resend the complete composed context.
7. Token estimation is character-based rather than tokenizer-based.

## Performance bottlenecks

1. Plan cache lookup occurs after reasoning.
2. Every cache get/set computes a database-wide knowledge version aggregate.
3. Vector sections are retrieved sequentially.
4. Multi-movie comparisons retrieve each movie and route serially within each profile.
5. Cast/crew graph retrieval creates an N+1 recommendation query pattern.
6. Catalog scans and filters can materialize unbounded movie arrays before limit/sort.
7. In-process movie profiles have no bounded size or eviction policy.
8. Verbose INFO logs serialize entire context, extraction, linking, reasoning, plans, and profiles on normal requests.
9. Strict JSON generation failures can waste the entire LLM call without repair.

The benchmark's approximately 2.6 ms P95 is not a production latency measurement because retrieval and LLM time are both zero in the deterministic adapter.

## Hallucination and knowledge-coverage risks

- Claim-level hallucinations are not detected.
- Structured metadata provenance can be mislabeled as Wikipedia.
- Recommendation fallback allows general knowledge but cannot validate title spelling, existence, availability, runtime, or preference compliance.
- Empty catalog retrieval for recommendations falls back gracefully, but the prompt may not retain the constraints that were dropped earlier.
- Unknown factual queries default to metadata retrieval and may return irrelevant metadata rather than clarification.
- Missing vector sections are cached as loaded, producing persistent false negatives.
- The knowledge model names many domains, but the persisted catalog serializer supplies only a subset.

## Recommended implementation order

No architectural refactor is required. Fix the existing stage contracts in this order:

1. **Clarification safety and planning crash** — prevent unresolved-reference rewrites from entering extraction and guarantee requirement-free clarification plans.
2. **Grounding correctness** — enforce claim-to-evidence support and factual citation coverage.
3. **Constraint preservation** — retain mood, theme, ending, runtime, decade, and explicit sort constraints through plan and recommendation execution.
4. **Franchise/person/studio execution** — make existing Knowledge Router inspect linked entity types and relationships.
5. **Semantic precedence** — explicit domains and capability should constrain surface-form task classification.
6. **Catalog sorting/ranking correctness** — remove title fallback for unsupported numeric sort fields and make constraints eligibility gates.
7. **Retrieval cache correctness** — avoid unconditional loaded-section markers, validate freshness, and move plan cache lookup earlier.
8. **Entity ambiguity** — canonical deduplication, character relationships, candidate margins, and catalog-derived aliases.
9. **Evaluation gate** — real orchestration adapter, category floors, and claim-level answer metrics.
10. **Performance** — parallel section retrieval, eliminate N+1 graph queries, bound scans/profile maps, and reduce logging payloads.

## Estimated engineering effort

| Workstream | Estimate |
|---|---:|
| Clarification and semantic precedence fixes | 3–5 engineer-days |
| Constraint preservation and recommendation correctness | 5–8 engineer-days |
| Franchise/person/studio and relationship retrieval | 8–12 engineer-days |
| Claim-level grounding and provenance | 8–12 engineer-days |
| Cache/retrieval correctness and performance | 5–8 engineer-days |
| Evaluation adapter, datasets, and CI gates | 7–10 engineer-days |
| Production smoke, load, and failure testing | 4–6 engineer-days |
| Total, with overlap | **30–45 engineer-days** |

## Production readiness decision

**Decision: No-go for a production launch that promises grounded answers.**

A limited internal alpha is reasonable if the product clearly labels recommendations as model-generated, avoids claiming citation-grade grounding, and records end-to-end traces. The critical clarification, grounding, recommendation-constraint, and evaluation-gate defects should be resolved before broader use.

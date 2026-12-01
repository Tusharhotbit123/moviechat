# Graph lookup: one `lookup(node, depth)` over the catalog

## Why

`MovieMetadataRepository` still has several kinds of lookup (`match`, `facts`, `related`, `query`) plus a separate section fetch in `MovieChunkRepository`. The catalog is really a graph: movies, people and genres are nodes, and credits, genres and "related" are links between them. If every entity is a node with a small tree that is read **level by level**, one function answers almost every question. The model (the decider) picks the node and how deep to read, and follows links itself.

This is an architecture step to judge the direction. Accuracy must not drop: the benchmark baseline stays the gate.

## Shape

**Node ids:** `movie:<uuid>`, `person:<uuid>`, `genre:<uuid>`. Links are always `{ id, name }` references, never copies.

| Node | Depth 0 | Depth 1 | Depth 2 | Depth 3 | Depth 4 |
|---|---|---|---|---|---|
| **movie** | id, title, year | + runtime, genres (links), directors (links), top 5 cast (links) | + full credits by role (links), budget, box office, release date, language, country, related movies (6 links) | + article outline (section names) | + text of one section (`section` given) or the lead |
| **person** | id, name | + roles (director/actor/… with film counts) | + filmography (movie links with role and year) | | |
| **genre** | id, name | + movie count | + movies (up to 20 links, by year) | | |

Each depth includes everything above it. Depth caps at what the node type has.

## API (in `repositories/movie-metadata/movie-metadata.repository.ts`)

```ts
lookup({ kind: 'match', text, year? })         // entry point: question → movie nodes (unchanged)
lookup({ kind: 'node', id, depth, section? })  // NEW: read one node to a depth
lookup({ kind: 'query', operation, movieIds? }) // cross-movie filters, lists, counts (unchanged)
```

- `node` replaces `facts` (movie at depth 2), `related` (part of movie depth 2) and the section fetch (movie depth 4).
- `match` and `query` stay as they are. A tree can't answer "movies under 90 minutes" or find the entry node.
- Built **on demand** with Drizzle over the existing tables (`movies`, `people`, `genres`, `movie_people`, `movie_genres`, knowledge chunks for depths 3–4). No schema change, no materialized view yet.

## Steps: agentic architecture first

The goal is to fix the agentic architecture. The model is the brain: it gets a small starting context and one `lookup` tool, and decides what to read next.

1. **Tool-calling loop** (`services/llm/llm.client.ts` + `generation`). Send an OpenAI-style `tools: [lookup]` definition (all three providers support it).
   - If the model replies with a tool call, run it, append the result as a `tool` message and call the model again.
   - Stop when it answers in text, with a cap of 3 tool calls per turn.
2. **One `lookup` tool** backed by the repository:
   - `{ kind: 'node', id, depth, section? }`;
   - `{ kind: 'match', text, year? }`, to find a movie by name, including one mentioned earlier in the chat;
   - `{ kind: 'query', operation }`, for cross-movie lists and counts.
   - Add the `node` kind (movie, person, genre) as specified above.
3. **Small starting context:** the matched movies at depth 1, plus the retrieved chunks. No full facts and no related list upfront; the model asks for more.
4. **Remove the custom tags:** `<retrieve>` and `<db>` become the `lookup` tool. Their parsing, the second-pass code and the prompt rules for them go away. `facts` and `related` are deleted once unused.
5. **Prompt:** replace rules 10 and 11 (tags) with short tool guidance ("use lookup when the context doesn't answer; read deeper or follow a link"). Citations still use the labels of what was provided, now including tool results.

## Verification

- **Baseline:** the existing 35-case metadata baseline still matches for `match` and `query`. A movie node at depth 2 contains the same values as `facts` today (same credits and order, same related movies).
- **Node checks:** Inception at depths 0–4; Christopher Nolan (person) at depths 0–2; Science fiction (genre) at depths 0–2; a section read ("Dangal" Plot).
- Typecheck, lint, and live `/api/chat` checks: director, catalog list, recommendation, Dangal ending.
- **Accuracy gate:** smoke set on gpt-oss before and after step 2. No drop.

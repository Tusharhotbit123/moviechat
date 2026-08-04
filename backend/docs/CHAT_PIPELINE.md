# Chat pipeline

`ConversationService.respond()` is the production application entry point for a
chat turn. It delegates the AI stages below to `TurnOrchestrator`, which runs
them in order and returns the turn outcome.

```text
User query
  → Query Preprocessing
  → Conversation Resolution
  → Query Analysis
  → Task Planning
  → Retrieval
  → Context Assembly
  → Prompt Assembly
  → LLM Generation
  → Response Post Processing
  → Response
```

## 1. Query Preprocessing

This stage is deterministic and preserves the original query. Stateless
processors run in this fixed order:

1. Input validation
2. Unicode normalization
3. Whitespace normalization
4. Character normalization
5. Lowercasing
6. Contraction expansion
7. Slang expansion
8. Repeated-character normalization
9. Repeated-punctuation normalization
10. Tokenization
11. Sentence splitting
12. Feature extraction
13. Language detection

The result contains the original and normalized query, tokens, semantic tokens,
sentences, language, metadata, and flags. It does not classify intent, remove
stop words, retrieve data, or call a model.

## 2. Conversation Resolution

This deterministic stage turns conversational references into explicit query
text and typed entities before semantic analysis. It resolves singular and
plural movie references, people, comparisons, franchises, sequel/prequel
relationships, and recommendation seeds from the persisted conversation state.
That state keeps active movies, people and franchises, recently mentioned and
comparison entities, the recommendation seed, and the previous intent, task,
and constraints.

For example, `What is the budget of it?` becomes
`What is the budget of Interstellar?`. Ambiguous or impossible references are
reported as unresolved and are never guessed. The original query remains
unchanged.

## 3. Query Analysis

This is the only stage that decides:

- intent and task
- emotion and sentiment
- entities and constraints
- retrieval strategy
- confidence

Intent and emotion use separate local Transformers.js models. `ModelManager`
loads them lazily, caches them, and never permits a runtime model download.
Deterministic analyzers supply the remaining structured fields.

Query Analysis consumes the resolved query and merges `ConversationContextService`'s typed
entities and constraints into its immutable result. That same result is passed
unchanged to downstream stages.

## 4. Task Planning

`TaskPlanner` converts the analysis into executable operations such as entity
lookup, vector search, catalog scan, filtering, sorting, limiting, or counting.
It selects workflow steps but does not reinterpret query meaning.

## 5. Retrieval

The selected strategy controls which retrievers execute:

- semantic search through PGVector
- keyword search
- exact entity lookup
- conversation memory
- no retrieval

Results are fused, deduplicated, deterministically reranked, and limited. A
returned chunk contains only its ID, score, source, section, and text.

## 6. Context Assembly

Context providers contribute structured blocks from retrieval, conversation
memory, verified statistics, or metadata. The engine removes exact duplicates,
orders blocks by priority, and keeps whole blocks within the token budget. It
does not summarize or rewrite evidence.

## 7. Prompt Assembly

A deterministic router chooses a predefined template for greetings, grounded
questions, recommendations, comparisons, statistics, metadata, follow-ups, or
casual conversation. Only relevant context block types are inserted.

No model selects or rewrites the prompt.

## 8. LLM Generation

The engine sends only the assembled system and user prompts to an `LLMGateway`.
Gateways own provider requests, timeouts, retries, cancellation, streaming, and
eligible failover. The engine does not retrieve data or apply business rules.

## 9. Response Post Processing

The final deterministic stage normalizes text, removes consecutive duplicate
paragraphs, filters unsafe HTML and links, repairs incomplete Markdown fences,
validates source references, and attaches trusted metadata.

## Debugging

Debug endpoints exist only when both conditions are true:

```dotenv
NODE_ENV=development
DEBUG_API_ENABLED=true
```

| Endpoint                      | Runs             |
| ----------------------------- | ---------------- |
| `POST /api/debug/preprocess`  | Preprocessing    |
| `POST /api/debug/analyze`     | Query Analysis   |
| `POST /api/debug/retrieve`    | Retrieval        |
| `POST /api/debug/context`     | Context Assembly |
| `POST /api/debug/prompt`      | Prompt Assembly  |
| `POST /api/debug/generate`    | Generation       |
| `POST /api/debug/postprocess` | Post-processing  |

These endpoints return compact results and are not part of the production API.

# Backend architecture

MovieChat is a modular TypeScript application. Each layer has one job:

```text
HTTP request
    ↓
Middleware        authentication, security, request IDs, validation
    ↓
Controller        HTTP input and output only
    ↓
Service           application and domain rules
    ↓
Repository        database access only
    ↓
PostgreSQL / Redis / external provider
```

Dependencies point inward through small interfaces. Provider-specific code stays
in gateways, database code stays in repositories, and HTTP code stays in
controllers.

## Main runtime components

- **Express API** serves authentication, conversations, chat, movies, search,
  and administration routes.
- **PostgreSQL and Prisma** store users, sessions, conversations, catalog data,
  knowledge documents, and chunks.
- **PGVector** supports semantic retrieval over stored knowledge.
- **Redis** stores caches and BullMQ queue state.
- **BullMQ workers** process ingestion, embeddings, movie synchronization,
  cleanup, and summaries.
- **ConversationService** owns conversation CRUD and the persisted chat-turn lifecycle.
- **TurnOrchestrator** in `conversation-pipeline.service.ts` runs the AI stages in a fixed order.
- **LLMFactory** supplies the configured planner and answer gateways.
- **GroundingPolicy** is retained under `services/chat/generation` as a future feature;
  it is not wired into the production pipeline.

## Chat responsibility boundaries

```text
Preprocessing → Conversation Resolution → Analysis → Planning → Retrieval
      → Context → Prompt → Generation → Post-processing
```

`ConversationContextService` owns deterministic references to prior entities and
makes them explicit before analysis. Query Analysis owns semantic decisions.
Later stages consume its immutable result and do not classify the query again.
Retrieval finds evidence but does not build prompts. Context Assembly organizes
evidence but does not rewrite it. Prompt Assembly uses deterministic templates.
Generation only calls the configured model. Post-processing only cleans and
formats the answer.

See [Chat pipeline](CHAT_PIPELINE.md) for the complete request flow.

## Authentication

Passwords are hashed with Argon2id. Login returns a short-lived access token and
a refresh token. Refresh tokens rotate on use, and only their hashes are stored.
Reusing an old refresh token revokes its token family.

Protected routes use bearer authentication:

```http
Authorization: Bearer <access-token>
```

Administrator routes additionally require the `ADMIN` or `SUPER_ADMIN` role.

## Background work

The API adds jobs to BullMQ. The worker consumes those jobs separately:

```text
API → Redis/BullMQ → Worker → PostgreSQL/PGVector
```

Local development starts both processes with `pnpm dev`. Production should run
`pnpm start` and `pnpm worker` as separate process types so they can scale
independently.

## Source layout

| Directory          | Responsibility                           |
| ------------------ | ---------------------------------------- |
| `src/controllers`  | HTTP handlers                            |
| `src/dto`          | Request validation schemas               |
| `src/services`     | Application logic and pipeline engines   |
| `src/repositories` | Persistence                              |
| `src/gateways`     | External provider adapters               |
| `src/interfaces`   | Shared contracts                         |
| `src/routes`       | Route registration                       |
| `src/middleware`   | Authentication, validation, and security |
| `src/workers`      | BullMQ consumers                         |

Knowledge services are grouped by domain while retaining separate capabilities:

```text
src/services/
├── chat/
│   ├── preprocessing/
│   └── ...
├── knowledge/
│   ├── wikipedia/
│   └── embeddings/
├── admin/
└── auth/
```

Wikipedia ingestion consumes the sibling embedding capability. Embeddings remain
independently usable by chat retrieval, search, workers, and maintenance tooling.
Conversational query preprocessing is owned by chat and remains outside the
knowledge hierarchy.

User self-service and profile management are intentionally outside the current
POC scope. Authentication remains:

`AuthController → AuthService → AuthRepository → PostgreSQL`

Passport supplies `req.user.id`, which conversation services use to enforce
ownership through `ConversationRepository`.

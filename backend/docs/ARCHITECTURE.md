# Architecture

## Request layering

```mermaid
flowchart LR
  HTTP --> Middleware --> Controller --> Zod[DTO validation] --> Service --> Repository --> Prisma --> PostgreSQL
  Service --> Cache[Redis cache]
  Service --> Provider[External provider interfaces]
  Service --> Queue[BullMQ]
```

`app.ts` composes infrastructure and domain dependencies. The source tree uses centralized MVC/layer folders with domain-specific subfolders. Services depend on narrow interfaces at external boundaries, keeping HTTP, business logic, and persistence concerns separate.

## Entity relationships

```mermaid
erDiagram
  User ||--o{ UserRole : has
  Role ||--o{ UserRole : assigned
  Role ||--o{ RolePermission : grants
  Permission ||--o{ RolePermission : included
  User ||--o{ Session : owns
  Session ||--o{ RefreshToken : rotates
  User ||--o{ Conversation : starts
  Conversation ||--o{ Message : contains
  KnowledgeDocument ||--o{ KnowledgeChunk : splits
  User ||--o{ AuditLog : acts
```

## Authentication flow

```mermaid
sequenceDiagram
  participant C as Client
  participant A as Auth service
  participant DB as PostgreSQL
  C->>A: credentials + device ID
  A->>DB: verify user, upsert device session
  A->>DB: store refresh token hash/family
  A-->>C: access + refresh JWT
  C->>A: refresh JWT
  A->>DB: verify unused hash and session
  A->>DB: atomically mark used + insert replacement
  A-->>C: rotated pair
  Note over A,DB: Reuse revokes the entire family
```

## RAG and ETL

```mermaid
flowchart TD
  Source[TMDB / Wikipedia / Markdown / PDF / JSON] --> Extract --> Normalize --> Clean --> Dedupe --> Chunk --> Metadata --> Embed --> PGV[(pgvector)] --> Redis
  Query --> QE[Query embedding] --> Hybrid[Vector + full-text search] --> Filter --> Rank --> Compress[Context selection] --> Prompt --> LLM --> SSE
```

JSON and Markdown adapters are implemented. All future connectors implement `DocumentSource`, so PDF, Wikipedia, and TMDB ingestion can be added without changing the ETL orchestration.

## Worker flow

```mermaid
flowchart LR
  API --> BullMQ --> E[Embedding worker]
  BullMQ --> K[Knowledge ETL worker]
  BullMQ --> M[Movie sync worker]
  BullMQ --> C[Cleanup worker]
  BullMQ --> S[Summary worker]
  E & K & M & C & S --> Logs[Pino logs]
```

Jobs retry five times with exponential backoff. Consumers run separately through `pnpm worker`; scale the worker process independently from the API.

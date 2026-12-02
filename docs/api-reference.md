# MovieChat backend API reference

What the Express backend (`backend/src`) exposes. Use it to rebuild the user app and the admin section in Next.js without reading the backend code. Everything here comes from the routes, zod DTOs, controllers and services, and the requests the current clients (`frontend/src`, `admin/src`) actually make. If something could not be pinned down, the doc says so.

---

## 1. Overview

### 1.1 Base URL and routing

| Item | Value |
|---|---|
| API prefix | `/api/v1` (`API_PREFIX` in `backend/src/constants`) |
| Default local base URL | `http://localhost:4000/api/v1` (`PORT` defaults to `4000`; both clients fall back to this when `VITE_API_URL` is unset) |
| Debug routes | `/api/debug/*`, mounted **only** when `NODE_ENV=development` **and** `DEBUG_API_ENABLED=true` (outside `/api/v1`) |
| Outside the prefix | `GET /health/live`, `GET /health/ready`, `GET /docs` (Swagger UI from `routes/openapi.ts`, which is incomplete) |
| Body parsing | JSON and urlencoded, 1 MB limit each. Uploads are `multipart/form-data` (see Admin). |
| CORS | Origins come from `CORS_ORIGINS` (comma-separated, defaults include `http://localhost:3000` and `http://localhost:3001`). `credentials: true`; methods GET, POST, PUT, PATCH, DELETE, OPTIONS. |
| Request ID | Send `x-request-id` to set your own. Otherwise the server makes a UUID. Every response echoes it in the `x-request-id` header, and error bodies carry it as `error.requestId`. |

Mount order in `routes/index.ts` (it matters for auth, see 1.3): `/auth`, then `/movies`, then the conversation router (mounted with no path, and it applies `authenticate` to **every** request that reaches it), then `/search`, then `/admin`.

### 1.2 Response envelope

Every JSON success uses `utils/api-response.ts`:

```json
{ "success": true, "data": <payload>, "meta": { "page": 1, "limit": 20, "total": 57 } }
```

`meta` appears only on the paginated admin lists. The exceptions, which are not JSON envelopes, are: the chat SSE stream, the file downloads (`/admin/jobs/:id/logs/download`, `/admin/knowledge-base/exports/:id/download`), the health endpoints (`{ "status": "ok" }`, `{ "status": "ready" }` or `503 { "status": "unavailable" }`) and rate-limit rejections.

### 1.3 Authentication model (current JWT system)

| Aspect | Behaviour |
|---|---|
| Login | `POST /auth/login` (or `/auth/register`) returns `{ user, tokens }`, where `tokens = { accessToken, refreshToken, expiresIn }`. |
| Header | `Authorization: Bearer <accessToken>` |
| Access token | HS256 JWT signed with `JWT_ACCESS_SECRET`. Claims are `sub` (user id), `sid` (session id), `email`, `roles[]`, `permissions[]`, `iat` and `exp`. The clients decode `roles` and `exp` on the client side. |
| Access TTL | `ACCESS_TOKEN_TTL`, default `15m`. **Exception:** when `NODE_ENV=development` and the user has ADMIN or SUPER_ADMIN, `DEVELOPMENT_ADMIN_ACCESS_TOKEN_TTL` (default `24h`) applies. `expiresIn` returns that TTL string, for example `"15m"`. |
| Refresh token | HS256 JWT signed with `JWT_REFRESH_SECRET`, `type: "refresh"`. Its expiry equals the session expiry: `REFRESH_TOKEN_TTL_DAYS` (default `30`) days from login. Rotating it does **not** extend that expiry. |
| Sessions | There is one session per `(userId, deviceId)`. Logging in again on the same `deviceId` revokes that session's earlier refresh tokens. Clients generate `deviceId` once (`crypto.randomUUID()`) and keep it in localStorage. |
| Refresh flow | On a `401` from any authenticated call, call `POST /auth/refresh { refreshToken }`, store the new pair, and retry once. Both clients serialise concurrent refreshes through a single in-flight promise. Refresh tokens are **single-use**. Reusing an already-used one revokes the whole token family and the session (`401 "Refresh token reuse detected; session revoked"`). |
| Per-request check | Each authenticated request reloads the user and session from the database. Inactive or deleted users and revoked or expired sessions get a `401`, even if the JWT is still valid. |
| Local E2E bypass | Only on the conversation router (`authenticate({ allowLocalE2e: true })`) and only when `NODE_ENV !== 'production'`. The header `x-moviechat-local-e2e: true` authenticates as an upserted user `local-e2e@moviechat.invalid` with roles `["USER"]`. Neither client sends it. |

**Auth side effect of mount order:** `/search` and `/admin/*` sit after the conversation router, so they first pass through its `authenticate({ allowLocalE2e: true })`. As a result:
- `/search` **requires a token** (or the E2E header). The OpenAPI file doesn't say this.
- `/admin/*` runs authentication twice. That is harmless, but an E2E-header request with no bearer token still ends in a `401` at the admin router.
- Any unknown path under `/api/v1` that isn't `/auth/*` or `/movies/*` returns `401` without a token, and `404` with one.
- `/auth/*` and `/movies/*` are **public**.

### 1.4 Roles

`RoleName` enum: `USER`, `PREMIUM`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`. Only one check exists: `authorize('ADMIN', 'SUPER_ADMIN')` on every `/admin/*` route. Failing it returns `403 FORBIDDEN "Insufficient role"`. A `requirePermission` middleware exists but no route uses it. `register` always gives a new user the single role `USER` (`AuthRepository.createUser`). Admins are created by `prisma/seed-admin.ts`; no API endpoint grants roles.

### 1.5 Rate limits (`express-rate-limit`, keyed per client IP, `trust proxy = 1`)

| Limiter | Window | Max | Applies to |
|---|---|---|---|
| `globalRateLimit` | 60 s | 120 | every request (health and docs included) |
| `authRateLimit` | 15 min | 20 | `POST /auth/register`, `/auth/login` and `/auth/refresh`, **combined** (refreshes count against it) |

Headers follow the IETF draft-8 format (`RateLimit-Policy`, `RateLimit`). No legacy `X-RateLimit-*`. A rejection is `429` with the library's default plain-text body (`Too many requests, please try again later.`), **not** the JSON error envelope.

### 1.6 Error format

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Conversation not found",
    "details": { },
    "requestId": "6a1f…"
  }
}
```

| Status | `code` | When |
|---|---|---|
| 400 | `BAD_REQUEST` | `BadRequestException` (business rules, bad upload, TMDB 404) |
| 400 | `UPLOAD_ERROR` | any `MulterError` (size or file-count limit). Message is `"CSV upload failed: <multer message>"`, and that includes knowledge-base uploads. |
| 400 | `VALIDATION_ERROR` | a raw `ZodError` reaching the handler (message `"Request validation failed"`) |
| 401 | `UNAUTHORIZED` | missing, invalid or expired token, bad credentials, bad refresh token |
| 403 | `FORBIDDEN` | wrong role |
| 404 | `NOT_FOUND` | missing resource, or unknown route (`"Route GET /x not found"`) |
| 409 | `CONFLICT` | duplicate email, inactive conversation, concurrent ingestion or transfer |
| 422 | `VALIDATION_ERROR` | **the normal case for bad input.** The `validate()` middleware rejects body, params or query with message `"Validation failed"` and `details` = zod `flatten()` → `{ "formErrors": [], "fieldErrors": { "email": ["Invalid email"] } }` |
| 500 | `INTERNAL_ERROR` | anything unhandled (message `"Internal server error"`), plus `InternalServerException` (for example `"TMDB is not configured"`) |

`details` appears only when the exception carries some: validation errors, and CSV manifest errors (`{ diagnostics: [...] }`, see 5.3).

### 1.7 Pagination conventions

| Style | Endpoints | Request | Response |
|---|---|---|---|
| Cursor | `GET /conversations` | `cursor` (a conversation id), `limit` | `data: { items, nextCursor }`. `nextCursor` is `null` when nothing more remains. |
| Page and limit | `GET /admin/jobs`, `/admin/documents`, `/admin/etl/jobs` | `page` ≥ 1 (default 1), `limit` 1–100 (default 20) | `data: [...]`, `meta: { page, limit, total }` |
| TMDB passthrough | `/movies/search`, `/popular`, `/upcoming`, `/top-rated` | `page` 1–500 (default 1) | TMDB's own `{ page, results, total_pages, total_results }` |
| Fixed cap, unpaginated | `/admin/etl/history` (100), `/admin/knowledge-base/transfers` (100), `/admin/etl/cache-status` revisions (50), conversation messages (100) | none | plain array |

---

## 2. Auth (`/api/v1/auth`)

### POST `/auth/register`
- **Auth:** public, `authRateLimit`
- **Used by:** frontend AuthPage (sign-up mode, `useAuthForm`)

| Field | Type | Req | Default | Constraints |
|---|---|---|---|---|
| `email` | string | yes | | valid email, ≤ 320 characters, lower-cased |
| `password` | string | yes | | 12–128 characters |
| `displayName` | string | yes | | trimmed, 2–120 characters |
| `deviceId` | string | yes | | 8–255 characters |
| `deviceName` | string | no | | ≤ 255 characters (the frontend sends `"MovieChat Web"`) |

**201**
```json
{ "success": true, "data": {
  "user": { "id": "uuid", "email": "a@b.com", "displayName": "Ana", "roles": ["USER"] },
  "tokens": { "accessToken": "eyJ…", "refreshToken": "eyJ…", "expiresIn": "15m" } } }
```
A new user's `roles` is always `["USER"]`.

**Errors:** `409 "Email is already registered"`, `422` validation, `429`.

### POST `/auth/login`
- **Auth:** public, `authRateLimit`
- **Used by:** frontend AuthPage; admin LoginPage

| Field | Type | Req | Default | Constraints |
|---|---|---|---|---|
| `email` | string | yes | | valid email, lower-cased |
| `password` | string | yes | | 1–128 characters |
| `deviceId` | string | yes | | 8–255 characters |
| `deviceName` | string | no | | ≤ 255 characters (admin sends `"Admin Studio"`) |

**200:** same shape as register (`{ user, tokens }`).
**Errors:** `401 "Invalid email or password"` (also returned for inactive or deleted users, or users with no password), `422`, `429`.
**Admin gate (client side):** the admin app checks `user.roles` for ADMIN or SUPER_ADMIN. If neither is present, it calls `/auth/logout` with the new token and shows "This account does not have admin access". The server does not block non-admins from logging in.

### POST `/auth/refresh`
- **Auth:** public (the refresh token is the credential), `authRateLimit`
- **Used by:** both clients, automatically on any `401`

| Field | Type | Req | Constraints |
|---|---|---|---|
| `refreshToken` | string | yes | ≥ 20 characters |

**200:** a **bare token pair**, not wrapped in `tokens`:
```json
{ "success": true, "data": { "accessToken": "eyJ…", "refreshToken": "eyJ…", "expiresIn": "15m" } }
```
**Errors (all 401):** `"Invalid refresh token"` (bad signature, expired, or wrong type), `"Refresh token expired or revoked"`, `"Refresh token reuse detected; session revoked"`.

### POST `/auth/logout`
- **Auth:** Bearer access token required
- **Used by:** both clients (`{ "allDevices": false }`)

| Field | Type | Req | Default | Constraints |
|---|---|---|---|---|
| `refreshToken` | string | no | | ≥ 20 characters. **Accepted but ignored** by the controller. |
| `allDevices` | boolean | no | `false` | `true` revokes every session the user has; `false` revokes only the current session (`sid`) |

**200** `{ "success": true, "data": { "loggedOut": true } }`
**Errors:** `401` without a valid access token, so an expired access token means the client must refresh first.

---

## 3. Conversations and chat (`/api/v1`)

All of these routes need a Bearer token (or the local E2E header outside production). Ownership is enforced: another user's conversation returns `404`.

**Conversation object** (Prisma `Conversation`): `id` (uuid), `userId`, `title` (≤ 200 characters), `status` (`ACTIVE` | `ARCHIVED` | `DELETED`), `summary` (string or null), `metadata` (JSON, default `{}`), `lastMessageAt` (null until the first turn), `deletedAt`, `createdAt`, `updatedAt`.

**Message object** (Prisma `Message`): `id`, `conversationId`, `role` (`USER` | `ASSISTANT` | `SYSTEM` | `TOOL`; only USER and ASSISTANT are written today), `content`, `tokenCount` (always null today), `model` (string or null), `sources` (JSON, default `[]`), `toolCalls` (null), `metadata` (JSON, default `{}`), `createdAt`.

### POST `/conversations`
- **Used by:** frontend ChatPage (on the first message, title = `prompt.slice(0, 70)`); admin Chat playground (title = `prompt.slice(0, 60)`)

| Field | Type | Req | Default | Constraints |
|---|---|---|---|---|
| `title` | string | no | `"New conversation"` | trimmed, 1–200 characters |

**201:** the bare Conversation row, **without** `messages`. The admin client's `Conversation` type expects `messages` here, but the server does not send them.
```json
{ "success": true, "data": { "id": "uuid", "userId": "uuid", "title": "Explain the ending of Interstellar",
  "status": "ACTIVE", "summary": null, "metadata": {}, "lastMessageAt": null, "deletedAt": null,
  "createdAt": "2026-11-30T10:00:00.000Z", "updatedAt": "2026-11-30T10:00:00.000Z" } }
```
The title is never updated automatically later on.

### GET `/conversations`
- **Used by:** frontend Sidebar (`?limit=30`; reads only `items` and ignores `nextCursor`)

| Query | Type | Req | Default | Constraints |
|---|---|---|---|---|
| `cursor` | uuid | no | | the `nextCursor` from the previous page |
| `limit` | int | no | 20 | 1–100 |

Returns the user's non-deleted conversations, **ARCHIVED ones included** (there is no status filter), ordered by `updatedAt` desc, then `id` desc. Each turn updates `lastMessageAt`, and that bumps `updatedAt`.

**200**
```json
{ "success": true, "data": {
  "items": [ { "id": "uuid", "title": "…", "status": "ACTIVE", "summary": null,
               "lastMessageAt": "2026-11-30T10:00:05.001Z", "createdAt": "…", "updatedAt": "…" } ],
  "nextCursor": "uuid-or-null" } }
```

### GET `/conversations/:id`
- **Used by:** frontend Sidebar → open conversation
- **Params:** `id` (uuid)

**200:** the full Conversation row plus `messages`: at most the **100 most recent, newest first**. The frontend reverses the array before display.
```json
{ "success": true, "data": { "id": "uuid", "userId": "uuid", "title": "…", "status": "ACTIVE", "summary": null,
  "metadata": {}, "lastMessageAt": "…", "deletedAt": null, "createdAt": "…", "updatedAt": "…",
  "messages": [
    { "id": "uuid", "conversationId": "uuid", "role": "ASSISTANT", "content": "Cooper … [1]",
      "tokenCount": null, "model": "sarvam:sarvam-m", "toolCalls": null,
      "sources": [ { "id": "chunk-uuid", "title": "Interstellar — Plot", "uri": "https://en.wikipedia.org/…", "score": 1 } ],
      "metadata": { "outcome": "SUCCESS", "latencyMs": 4210, "…": "see §4.5" },
      "createdAt": "2026-11-30T10:00:05.001Z" },
    { "id": "uuid", "conversationId": "uuid", "role": "USER", "content": "Explain the ending of Interstellar",
      "tokenCount": null, "model": null, "toolCalls": null, "sources": [], "metadata": {},
      "createdAt": "2026-11-30T10:00:05.000Z" } ] } }
```
The `model` value is illustrative: it is `"<provider>:<model>"` from config.
**Errors:** `404 "Conversation not found"`, `422` for a non-uuid id.

Note that stored sources use **`uri`**, while live SSE sources use **`sourceUri`** (the frontend `Source` type accepts both). The frontend also reads `message.blocks`, which the backend never sends.

### PATCH `/conversations/:id/archive`
- **Used by:** **unused by current clients**
- **Params:** `id` (uuid). No body.

**200** `{ "success": true, "data": { "archived": true } }`. Sets `status = ARCHIVED`. Streaming to an archived conversation later fails with `Conversation is not active` (see 4.4). No endpoint un-archives a conversation.
**Errors:** `404 "Conversation not found"`.

### DELETE `/conversations/:id`
- **Used by:** frontend Sidebar delete (optimistic, rolls back on error)
- **Params:** `id` (uuid)

**200** `{ "success": true, "data": { "deleted": true } }`. This is a soft delete: it sets `deletedAt` and `status = DELETED`, and the conversation disappears from list and get.
**Errors:** `404 "Conversation not found"` (also returned when it is already deleted).

### POST `/chat/:conversationId/stream`
- **Used by:** frontend ChatPage (`api/chat.ts`); admin Chat playground
- **Response:** `text/event-stream` (see section 4 for the full contract)

| Where | Field | Type | Req | Constraints |
|---|---|---|---|---|
| params | `conversationId` | uuid | yes | |
| body | `message` | string | yes | trimmed, 1–8000 characters (the admin input caps at 4000 on the client) |

---

## 4. Chat SSE contract

### 4.1 Transport
- `POST` with a JSON body, so `EventSource` **cannot** be used. Use `fetch` with a `ReadableStream` reader.
- Response headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`. The status is **200, sent before any work starts**.
- Frame format: exactly one `event:` line and one `data:` line holding single-line JSON, then a blank line:
  ```
  event: sources
  data: [{"id":"…","title":"…"}]

  ```
- Validation, auth and rate-limit failures happen **before** the stream opens. They come back as ordinary JSON errors (`401`, `422` or `429`), so check `response.ok` first.
- Compression middleware is active. Proxies must not buffer the stream.

### 4.2 Events, in order (success path)

| # | Event | `data` payload | Notes |
|---|---|---|---|
| 1 | `status` | `{ "stage": "thinking" }` | Sent once, right after the ownership and status checks pass. There are no other stages. |
| 2 | `sources` | `Source[]` (see 4.3); can be `[]` | Sent after the whole RAG pipeline has finished |
| 3 | `token` | `{ "token": "<entire answer>" }` | **One event carrying the full Markdown answer.** It is not streamed token by token, because the pipeline runs to completion first. Clients should still append, in case this ever changes. |
| 4 | `done` | `{ "messageId": "<assistant message uuid>", "latencyMs": 4210 }` | The turn is already saved by the time this arrives. `latencyMs` is measured server-side from turn start to save. |

On a failure: `event: error`, `data: { "message": "<error message>" }`, and then the stream closes. **No `done` follows.**

The current frontend treats a stream that ends without `done` as an error ("Chat stream ended before the answer was completed"). It also listens for `content`, `structured` and `response` events. **The backend never emits those.**

### 4.3 `sources` items (live stream)

The pipeline's `RetrievedChunk` objects, with `content` stripped:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Chunk uuid for `kind: "chunk"`; `"catalog:<movieId>"` for `kind: "fact"` and `kind: "catalog-query"` |
| `documentId` | string | The reference id: the chunk id for chunks, the movie id for facts and catalog rows. It is **not** necessarily a `KnowledgeDocument` id. |
| `title` | string | `"<Movie title> — <Section>"` when the reference has a section, otherwise the movie title |
| `sourceUri` | string | Wikipedia URL |
| `score` | number | Always `1` |
| `metadata` | object | `{ "kind": "chunk" \| "fact" \| "catalog-query", "movieTitle": string }` |

Order: first the references the answer actually **cites**, numbered in order of first citation. The answer text uses `[1]`, `[2]`… matching positions 1, 2… in this list (`CitationMapper` renumbers `[2]` and `[F1]` into a single sequence). After those come catalog-lookup rows (`kind: "catalog-query"`) when the model ran a database lookup. Those rows are listed but are not cited by number.

```json
[ { "id": "3f0c…", "documentId": "3f0c…", "title": "Interstellar — Plot",
    "sourceUri": "https://en.wikipedia.org/wiki/Interstellar_(film)", "score": 1,
    "metadata": { "kind": "chunk", "movieTitle": "Interstellar" } },
  { "id": "catalog:9a1e…", "documentId": "9a1e…", "title": "Interstellar",
    "sourceUri": "https://en.wikipedia.org/wiki/Interstellar_(film)", "score": 1,
    "metadata": { "kind": "fact", "movieTitle": "Interstellar" } } ]
```

### 4.4 Failure behaviour

| Situation | What the client sees | Saved? |
|---|---|---|
| Conversation missing or not owned | 200 stream → `error { "message": "Conversation not found" }` (no `status` event first) | no |
| Conversation ARCHIVED or DELETED | 200 stream → `error { "message": "Conversation is not active" }` | no |
| Another turn running on the same conversation | The request **waits** on a Redis lock (`conversation-turn:<id>`, 120 s TTL with a heartbeat), polling up to 125 s. Turns run one after another, each with the other's history. On timeout: `error { "message": "Conversation already has an active turn" }` | no |
| Pipeline (LLM or retrieval) throws | **No `error` event.** The normal sequence still runs. `sources: []`, then `token` with `"The answer service is temporarily unavailable. Please try again."`, then `done`. Stored metadata has `outcome: "GENERATION_FAILURE"` and `generationError`. | yes |
| No evidence found | Normal sequence. The answer is `"I couldn't find that in the knowledge base."` (or the catalog lead text with an empty list), and `outcome: "INSUFFICIENT_EVIDENCE"` | yes |
| DB save fails, or another unexpected throw | `error { "message": <Error.message> }` after `status` (and possibly after `sources`) | no |
| Client aborts (AbortController) or disconnects | The server notices on the next event and stops. The pipeline call already in flight keeps running server-side, but if the disconnect happens before `sources` is processed, `commitTurn` never runs, so **neither the user message nor the answer is saved** | no, if aborted before commit |

The user message is persisted **only together with** the assistant reply, in one transaction (`commitTurn`). A turn that fails before commit leaves no trace in history.

### 4.5 What the saved turn contains (`commitTurn`)

The USER message gets `content` = the raw message, plus the defaults (`sources: []`, `metadata: {}`, `model: null`).

The ASSISTANT message gets `createdAt` = the user message's time + 1 ms, and:

| Column | Value |
|---|---|
| `content` | the final answer (exactly what `token` carried) |
| `model` | `"<provider>:<model>"` from the generation, or `null` on `GENERATION_FAILURE` |
| `sources` | `[{ "id", "title", "uri", "score" }]`, the same list as the SSE `sources` but with only those four fields, and `sourceUri` renamed to `uri` |
| `metadata` | the object below |

`metadata` is built in `ConversationService.respond` from the `TurnOutcome` (`interfaces/chat/turn-outcome.interface.ts`):

| Key | Type | Present when |
|---|---|---|
| `outcome` | `"SUCCESS"` \| `"INSUFFICIENT_EVIDENCE"` \| `"GENERATION_FAILURE"` | always |
| `latencyMs` | number | always (the same value as `done.latencyMs`) |
| `generationError` | string | the pipeline threw |
| `inputTokens`, `outputTokens`, `generationTimeMs` | number | a generation happened |
| `matchedMovies` | `[{ "title": string, "year": number \| null }]` | not a failure |
| `retrieveRequest` | `{ "movie": string, "year": number \| null, "section": string \| null }` | the model asked for another movie or section (`<retrieve …/>`) |
| `retrieveRequestResolved` | string \| null | with `retrieveRequest` (the title it resolved to) |
| `relevant` | boolean | not a failure |
| `topSimilarity` | number | not a failure |
| `retrievedChunks` | number | not a failure |
| `grounded` | boolean | not a failure |
| `groundingRule` | `"uncited-facts"` \| `null` | not a failure |
| `dbOperation` | `{ "op": "filter"\|"top"\|"count"\|"filmography"\|"related", "where": {year?, runtime?, genre?, language?, country?, director?, actor?, composer?, writer?}, "sort"?: {field: "year"\|"runtime"\|"box_office"\|"title", direction: "asc"\|"desc"}, "limit": 1–20, "exclude": string[], "movie"?: string }` | the model ran a catalog lookup |
| `dbRows` | number | with `dbOperation` |
| `dbOperationInvalid` | `true` | the model emitted an invalid `<db>` block |

### 4.6 Minimal client reader (TypeScript)

```ts
const res = await fetch(`${API}/chat/${id}/stream`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({ message }),
  signal, // AbortController for a "stop" button
});
if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message ?? `HTTP ${res.status}`);
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = '', answer = '', done = false;
for (;;) {
  const { value, done: end } = await reader.read();
  buffer += decoder.decode(value, { stream: !end });
  const frames = buffer.split('\n\n');
  buffer = frames.pop() ?? '';
  for (const frame of frames) {
    const event = /^event:\s*(.+)$/m.exec(frame)?.[1];
    const raw = /^data:\s*(.+)$/m.exec(frame)?.[1];
    if (!event || !raw) continue;
    const data = JSON.parse(raw);
    if (event === 'status') {/* data.stage === 'thinking' */}
    if (event === 'sources') {/* data: Source[] */}
    if (event === 'token') answer += data.token;
    if (event === 'done') done = true; // data.messageId, data.latencyMs
    if (event === 'error') throw new Error(data.message);
  }
  if (end) break;
}
if (!done) throw new Error('Stream ended before done');
```
A 401 on this POST should go through the same refresh-and-retry path as other calls (both current clients do this through `authenticatedFetch`).

---

## 5. Movies (`/api/v1/movies`): TMDB proxy

- **Auth:** **public**, no token needed.
- **Response:** `data` is the **raw TMDB v3 JSON**, unchanged, for the TMDB path listed. Every request adds `language = ETL_LIVE_SYNC_LANGUAGE` (an env var). Responses are cached in Redis under `tmdb:<path?query>` for the TTL shown.
- **Errors (all endpoints):** `400 BAD_REQUEST "TMDB resource not found"` (TMDB returned 404), `500 "TMDB is not configured"` (no `TMDB_API_TOKEN`), `500 "TMDB request failed"` (other TMDB errors), and a 10 s fetch timeout (surfaces as a 500), plus `422` validation.
- Images are built on the client: `https://image.tmdb.org/t/p/<size><poster_path>` (admin uses `w500` and `w1280`).

| Method and path | Query or params (type, default, constraints) | TMDB upstream | Cache | Used by |
|---|---|---|---|---|
| GET `/movies/search` | `q` string, required, trimmed, 1–200; `page` int, default 1, 1–500 | `/search/multi?query&page&include_adult=false` | 30 min | admin Movie explorer (filters out `media_type === "person"` on the client) |
| GET `/movies/trending` | `window` `day`\|`week`, default `day` | `/trending/all/{window}` | 15 min | admin Movie explorer (`window=week`, drops persons) |
| GET `/movies/popular` | `type` `movie`\|`tv`, default `movie`; `page` 1–500, default 1 | `/{type}/popular` | 30 min | **unused by current clients** |
| GET `/movies/upcoming` | `page` 1–500, default 1 | `/movie/upcoming` | 1 h | **unused by current clients** |
| GET `/movies/top-rated` | `type` `movie`\|`tv`, default `movie`; `page` 1–500, default 1 | `/{type}/top_rated` | 1 h | **unused by current clients** |
| GET `/movies/genres` | `type` `movie`\|`tv`, default `movie` | `/genre/{type}/list` | 24 h | **unused by current clients** |
| GET `/movies/person/:id` | `id` positive int | `/person/{id}?append_to_response=combined_credits,external_ids` | 24 h | **unused by current clients** |
| GET `/movies/:type/:id` | `type` `movie`\|`tv`; `id` positive int | `/{type}/{id}?append_to_response=credits,keywords,videos,external_ids,recommendations,release_dates,content_ratings` | 6 h | admin Movie explorer detail view |
| GET `/movies/:type/:id/recommendations` | same as above | `/{type}/{id}/recommendations` | 1 h | **unused by current clients** |

Example (`/movies/trending?window=week`), trimmed to the fields the admin uses:
```json
{ "success": true, "data": { "page": 1, "total_pages": 500, "total_results": 10000,
  "results": [ { "id": 157336, "media_type": "movie", "title": "Interstellar", "overview": "…",
                 "poster_path": "/gEU2….jpg", "backdrop_path": "/xJH….jpg", "release_date": "2014-11-05",
                 "vote_average": 8.4 } ] } }
```
Detail fields the admin reads: `id`, `title`/`name`, `tagline`, `overview`, `poster_path`, `backdrop_path`, `release_date`/`first_air_date`, `vote_average`, `genres[{id,name}]`, `runtime`, `number_of_seasons`.

Route order: `/search`, `/trending`, `/popular`, `/upcoming`, `/top-rated`, `/genres` and `/person/:id` are declared before `/:type/:id`, so they never collide with it.

---

## 6. Search (`/api/v1/search`): knowledge-base hybrid search

### GET `/search`
- **Auth:** Bearer token required (the side effect described in 1.3). No role check.
- **Used by:** **unused by current clients**

| Query | Type | Req | Default | Constraints |
|---|---|---|---|---|
| `q` | string | yes | | 2–1000 characters (trimmed and cut to 2000 on the server) |
| `topK` | int | no | 8 | 1–20 |

The server embeds `q` with the local embedding model, then runs `VectorRepository.hybridSearch` (0.75 × cosine + 0.25 × `ts_rank_cd`) over `READY` Wikipedia chunks embedded with the current embedding model. It drops results with `score ≤ 0.15`.

**200:** an array of `RetrievedChunk` objects, `content` included:
```json
{ "success": true, "data": [ { "id": "chunk-uuid", "documentId": "doc-uuid", "movieId": "movie-uuid",
  "title": "Interstellar (film)", "content": "…chunk text…", "sourceUri": "https://en.wikipedia.org/…",
  "metadata": { "section": "Plot", "embeddingModel": "…", "…": "…" }, "score": 0.62 } ] }
```
An empty embedding returns `[]`. Chunk `metadata` keys depend on ingestion (`section`, `sourceUrl` and `embeddingModel` are referenced in the code). Its full shape isn't documented here.

---

## 7. Admin (`/api/v1/admin`)

**Every route:** a Bearer token, **and** the role ADMIN or SUPER_ADMIN (`403 "Insufficient role"` otherwise). An `auditAdminMutation` middleware exists in `middleware/security` but **is not mounted**, so no audit rows are written.

Ids in paths are uuids (`jobIdSchema`). A bad id returns `422`.

### 7.1 Shared shapes

**IngestionJob** (as returned by `IngestionJobService.present`):

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | also the BullMQ job id |
| `status` | `PENDING`\|`RUNNING`\|`PAUSED`\|`COMPLETED`\|`FAILED`\|`CANCELLED` | |
| `totalDocuments`, `processedDocuments`, `failedDocuments`, `skippedDocuments` | int | |
| `currentDocument` | string \| null | `"Title (Year)"` |
| `currentStage` | string \| null | for example `queued`, `resuming`, `cancellation_requested`, `queue_failed`, or a per-movie stage |
| `percentage` | number | processed ÷ total × 100, 2 decimals |
| `elapsedTimeMs` | number | |
| `etaMs` | number \| null | only while the job is active and something has been processed |
| `startedAt`, `finishedAt` | ISO \| null | |
| `cancelRequested`, `paused` | boolean | |
| `error` | string \| null | |
| `payload` | `{ "fileName": string, "size": number, "mapping": { title?, year?, imdbId? } }` | |
| `result` | IngestionSnapshot \| null | written live by the worker |
| `createdBy` | uuid \| null | the admin user id |
| `createdAt`, `updatedAt` | ISO | |
| `logs` | `[{ id, level: "INFO"\|"WARN"\|"ERROR", stage, document, message, createdAt }]` | **only** on `GET /admin/etl/jobs/:id` (the latest 500, oldest first) |

**IngestionSnapshot** (`result`, built in `workers/bullmq/runner.ts`): `total`, `completed`, `imported`, `failed`, `skipped`, `currentMovie`, `currentStage`, `totalChunks`, `totalEmbeddings`, `elapsedMs`, `estimatedRemainingMs` (number or null), `startedAt` (ISO), and `movies[]`. Each movie entry is `{ index, total, movie, year, stage: "queued"|"resolving"|"fetching"|"extracting"|"chunking"|"embedding"|"persisting"|"completed"|"failed"|"skipped", article?, sourceUrl?, chunks?, durationMs?, reason? }`, keeping at most the 500 most recent. A run that ends as cancelled also stores `cancelled: true` in the BullMQ return value. Whether that reaches `result` was not verified.

**KnowledgeBaseTransfer** (`KnowledgeBaseTransferService.present`): `id`, `type` (`EXPORT`\|`IMPORT`), `mode` (`REPLACE`\|`MERGE`\|null), `status` (`PENDING`\|`RUNNING`\|`COMPLETED`\|`FAILED`), `progress` (int 0–100; the worker sets stage checkpoints such as 10 `exporting_tables`, 20 `restoring_tables`, 45 `staging_import`, 90 `verifying_archive`, 95 `verifying_restore`), `currentStage`, `fileName`, `fileSize` (number \| null), `checksum` (sha256 hex \| null), `error`, `startedAt`, `finishedAt`, `createdBy`, `createdAt`, `updatedAt`, and `downloadAvailable` (true only for a COMPLETED EXPORT).

**Job** (the generic `jobs` table, a mirror of BullMQ jobs on non-ingestion queues): `id`, `queue`, `name`, `bullJobId`, `status` (`WAITING`\|`ACTIVE`\|`PAUSED`\|`COMPLETED`\|`FAILED`\|`DELAYED`), `payload`, `result`, `error`, `attempts`, `startedAt`, `completedAt`, `createdAt`, `updatedAt`.

### 7.2 Dashboard and catalogue

#### GET `/admin/overview`
- **Used by:** Overview page

**200**
```json
{ "success": true, "data": { "documents": 1200, "chunks": 48000, "jobs": 14, "failed": 1,
  "recent": [ /* up to 6 IngestionJob, newest first, no logs */ ] } }
```
`documents` and `chunks` count all knowledge documents and chunks. `jobs` is the **total number of ingestion jobs**. `failed` counts ingestion jobs with status FAILED.

#### GET `/admin/documents`
- **Used by:** Documents ("Knowledge base") page, `?limit=100` (first page only)
- **Query:** `page` (default 1, ≥ 1), `limit` (default 20, 1–100)

**200:** `data` = KnowledgeDocument rows, newest first, each with a chunk count. `meta: { page, limit, total }`.
```json
{ "success": true, "data": [ { "id": "uuid", "sourceType": "wikipedia", "sourceUri": "https://en.wikipedia.org/…",
  "externalId": null, "title": "Interstellar (film)", "contentHash": "sha256…", "metadata": { },
  "status": "READY", "error": null, "movieId": "uuid", "createdAt": "…", "updatedAt": "…",
  "_count": { "chunks": 41 } } ], "meta": { "page": 1, "limit": 100, "total": 1200 } }
```
`status` is one of `PENDING`\|`PROCESSING`\|`READY`\|`FAILED`.

#### GET `/admin/etl/cache-status`
- **Used by:** Cache ("Wikipedia cache") page

**200**
```json
{ "success": true, "data": { "articles": 1200, "cachedPages": 3400, "lastIngestionAt": "ISO-or-null",
  "revisions": [ { "id": "doc-uuid", "title": "…", "revisionId": 1234567, "pageId": 98765, "updatedAt": "…" } ] } }
```
`articles` = Wikipedia documents. `cachedPages` = unexpired MediaWiki API cache rows. `revisions` = the 50 most recently updated Wikipedia documents, with `revisionId` and `pageId` taken from document metadata (null when absent).

### 7.3 CSV ingestion (Wikipedia knowledge ETL)

#### Upload rules (from `@moviechat/csv-manifest`, now deleted from disk and read from `git show HEAD:packages/csv-manifest`)

| Rule | Value |
|---|---|
| Form field | `file` (multipart). Exactly one file. |
| Max size | `MAX_CSV_BYTES` = 10 MB (10 × 1024 × 1024). Over the limit → `400 UPLOAD_ERROR "CSV upload failed: File too large"` |
| Accepted file | name ends in `.csv` (case-insensitive) **and** MIME is one of `""`, `application/csv`, `application/octet-stream`, `application/vnd.ms-excel`, `text/csv`, `text/plain`. Otherwise → `400 "File must have a .csv extension and a supported CSV MIME type"` |
| Encoding | strict UTF-8 (`INVALID_UTF8`). A BOM is allowed. |
| Parsing | RFC 4180, trims cells, skips empty lines, every row needs the same column count (`CSV_PARSE_ERROR` or the parser's own code) |
| Rows | a header row plus at least 1 data row (`EMPTY_MANIFEST`) |
| Headers | normalised (trimmed, lower-cased, spaces, `_` and `-` removed); duplicates after normalising → `DUPLICATE_HEADER` |
| Required columns | `title`, `year` (`MISSING_HEADER`). Optional `imdb_id`, matched by the aliases `imdbid` or `imdb` after normalising. |
| Mapping (optional) | form field `mapping` = a JSON string `{ "title"?: "<header>", "year"?: "<header>", "imdbId"?: "<header>" }` (each a non-empty string). Invalid JSON or shape → `400 "Mapping must be valid JSON with column names"`. A mapped `imdbId` header that isn't found → `MISSING_HEADER`. |
| Row checks | title must not be empty (`EMPTY_TITLE`); year an integer from 1888 to 2200 (`INVALID_YEAR`); IMDb id empty or `tt` + 7–10 digits (`INVALID_IMDB_ID`, lower-cased when stored); (title, year) pairs unique, case-insensitive (`DUPLICATE_MOVIE`). **Any row error rejects the whole file.** |
| Error response | `400 BAD_REQUEST`, `message` = a readable per-row summary (`"Row 3\n- year: invalid year (received \"19x9\"; expected an integer between 1888 and 2200; code INVALID_YEAR)"`), `details.diagnostics = [{ row, field: "csv"\|"headers"\|"title"\|"year"\|"imdb_id", received, expected, code, message }]` |

The admin Ingestion page ran the same validation in the browser (`parseMovieManifest`) to show a preview table before upload. Re-implementing that preview needs a copy of these rules.

#### POST `/admin/etl/jobs/start`
- **Used by:** Ingestion page ("Start ingestion", sends `mapping: "{}"`)
- **Body:** multipart, `file` (required) plus `mapping` (optional, see above)

**202:** the new IngestionJob (`status: "PENDING"`, `currentStage: "queued"`). It is queued on `knowledgeEtl` as `csv-import`.
**Errors:** `400` (no file: `"A CSV file is required"`; invalid file or manifest, see above), `409 "Another ingestion job is already active"`, `409 "Wait for the active knowledge-base import to finish before starting ingestion"`, `500` if queueing fails (the job is then marked FAILED with stage `queue_failed`).

#### POST `/admin/etl/import`
- Same handler as `/admin/etl/jobs/start` (an alias). **Unused by current clients.**

#### GET `/admin/etl/jobs`
- **Used by:** Ingestion page (`?limit=100`, polled every 2 s while any job is active); History page (`?limit=100`, through `api.ingestionHistory`)
- **Query:** `page` (default 1), `limit` (default **20**, 1–100). The controller has a fallback of 50, but the DTO default of 20 always applies first.

**200:** `data` = IngestionJob[] (no logs), newest first. `meta: { page, limit, total }`.

#### GET `/admin/etl/history`
- **Unused by current clients.** Despite its name, `api.ingestionHistory` calls `/admin/etl/jobs`.

**200:** `data` = IngestionJob[] (the newest 100, no logs, no `meta`).

#### GET `/admin/etl/jobs/:id`
- **Used by:** Ingestion page (the selected job, polled every 2 s while active)

**200:** an IngestionJob **with `logs`** (up to 500, oldest first). **Errors:** `404 "Ingestion job not found"`.

#### POST `/admin/etl/jobs/:id/pause` and POST `/admin/jobs/:id/pause`
- **Used by:** Ingestion page detail ("Pause") through the `/etl/` path. The `/admin/jobs/:id/pause` alias is **unused by current clients**.

**200:** the updated IngestionJob (`status: "PAUSED"`, `paused: true`). The worker pauses after its current document. Calling it on a job that is already paused returns the job unchanged.
**Errors:** `404`, `400 "Only a running ingestion can be paused"`, `400 "A cancelled ingestion cannot be paused"`.

#### POST `/admin/etl/jobs/:id/resume` and POST `/admin/jobs/:id/resume`
- **Used by:** Ingestion page detail ("Resume") through the `/etl/` path. The alias is **unused by current clients**.

**200:** the updated IngestionJob (`status: "RUNNING"`, `currentStage: "resuming"`). Calling it on a job that is already running returns the job unchanged.
**Errors:** `404`, `400 "Only a paused ingestion can be resumed"`, `400 "A cancelled ingestion cannot be resumed"`.

#### POST `/admin/etl/jobs/:id/cancel`
- **Used by:** Ingestion page (confirmed "Cancel")

**202:** an IngestionJob (no logs), with `cancelRequested: true`. The current document finishes first. A job that has already finished is returned unchanged.
**Errors:** `404`, `400 "The ingestion cannot be cancelled"`.

#### DELETE `/admin/etl/jobs/:id`
- **Used by:** Ingestion page (confirmed "Delete")

**200** `{ "id": "uuid", "deleted": true }`. An unknown id **also returns 200**, because the operation is idempotent.
**Errors:** `400 "Only completed, failed, or cancelled ingestion jobs can be deleted"`, `400 "An active ingestion job cannot be deleted"`.

#### GET `/admin/jobs/:id/logs/download`
- **Used by:** History page (the download icon on each row)

**200** `text/plain; charset=utf-8`, `Content-Disposition: attachment; filename="wikipedia-ingestion-<id>.log"`. The body has one line per log entry: `<ISO>  [LEVEL] message`. For an ingestion job, that means up to its 500 most recent log entries. For a generic Job, it means the BullMQ logs since the latest `Started <name>`. Fetch it with the auth header and save it as a blob, because a plain `<a href>` sends no token.
**Errors:** `404 "Job not found"`, `400 "Unsupported queue: …"`.

### 7.4 Generic BullMQ jobs (all unused by current clients)

| Method and path | Input | 2xx response | Errors |
|---|---|---|---|
| POST `/admin/jobs` | body `{ queue: "embeddings"\|"knowledgeEtl"\|"cleanup"\|"summary" (req), name: string 1–100 (req), payload: object (default {}) }` | **202** `{ "id": "<bull job id>", "queue": "…" }` | 422 |
| GET `/admin/jobs` | query `page`, `limit` (default 20, max 100) | 200 Job[], `meta {page,limit,total}` | |
| POST `/admin/jobs/:id/retry` | | **202** `{ "id", "status": "WAITING" }` | 404 `"Job not found"` / `"BullMQ job has expired and cannot be retried"`; 400 `"Job has no BullMQ reference"`, `"Unsupported queue: …"`, `"Only failed jobs can be retried"` |
| GET `/admin/jobs/:id/logs` | id = an ingestion job **or** a generic Job | 200 `{ "logs": string[], "count": n, "historyCount": n, "progress": n }`. For an ingestion job: `historyCount: 0`, `progress` = percentage. For a Job with no `bullJobId`: `{ logs: [], count: 0, progress: 0 }` (no `historyCount`). | 404, 400 |
| DELETE `/admin/jobs/:id` | an ingestion id is delegated to the ingestion delete; otherwise removes the Job and its BullMQ job | 200 `{ "id", "deleted": true }` | 404 `"Job not found"`, 400 `"Active jobs cannot be deleted"` |

(The admin `api.ts` has wrappers for `jobs`, `retry` and `jobLogs`, but no page calls them.)

### 7.5 Knowledge-base migration (PostgreSQL archive export and import)

#### GET `/admin/knowledge-base/transfers`
- **Used by:** Knowledge-base migration page (polled every 2 s)

**200:** KnowledgeBaseTransfer[] (the newest 100).

#### POST `/admin/knowledge-base/export`
- **Used by:** the migration page "Export knowledge base". No body.

**202:** a KnowledgeBaseTransfer (`type: "EXPORT"`, `status: "PENDING"`, `fileName: "moviechat-knowledge-base-<ISO with - for :>.dump"`). It is queued on `knowledgeTransfer`.
**Errors:** `409 "Another knowledge-base transfer is already active"`.

#### POST `/admin/knowledge-base/import`
- **Used by:** the migration page (drop an archive, then "Merge" or "Replace", with a confirmation dialog)
- **Body:** multipart

| Field | Type | Req | Constraints |
|---|---|---|---|
| `file` | file | yes | one file; name must end in `.dump` or `.backup` (case-insensitive), else `400 "Import file must have a .dump or .backup extension"`; size ≤ `KB_TRANSFER_MAX_BYTES` (default 2 GiB; env range 1 MiB–10 GiB), else `400 UPLOAD_ERROR "CSV upload failed: File too large"` (the message says CSV even for this upload). Stored on disk under `KB_TRANSFER_STORAGE_PATH/incoming`. |
| `mode` | `"REPLACE"` \| `"MERGE"` | yes | otherwise `400 "Import mode must be REPLACE or MERGE"` |

**202:** a KnowledgeBaseTransfer (`type: "IMPORT"`, `mode`, `fileSize`).
**Errors:** `400 "A PostgreSQL archive is required"`, `409 "Pause, cancel, or finish the active ingestion before importing a knowledge base"`, `409 "Another knowledge-base transfer is already active"`. The archive itself is validated asynchronously by the worker (`KB_TRANSFER_MAX_EXPANDED_BYTES`, `KB_TRANSFER_TOOL_TIMEOUT_MS`), and failures show up as `status: "FAILED"` with `error`.

#### GET `/admin/knowledge-base/exports/:id/download`
- **Used by:** the migration page ("Download" on a completed export; fetched with auth, then saved as a blob named `fileName`)

**200:** a binary file download (`res.download`, filename = `fileName`).
**Errors:** `404 "Knowledge-base export not found"`, `400 "The knowledge-base export is not ready to download"`, `400 "The stored export path is invalid"`. A file missing from disk surfaces as a `500`.

#### GET `/admin/knowledge-base/transfers/:id`
- **Unused by current clients.** The `api.knowledgeBaseTransfer` wrapper exists but no page calls it.

**200:** a KnowledgeBaseTransfer. **Errors:** `404 "Knowledge-base transfer not found"`.

#### DELETE `/admin/knowledge-base/transfers/:id`
- **Used by:** the migration page (confirmed delete)

**200** `{ "id": "uuid", "deleted": true }`. This also deletes the archive file.
**Errors:** `404`, `409 "An active knowledge-base transfer cannot be deleted"`.

---

## 8. Debug (`/api/debug`): development only

Mounted only when `NODE_ENV=development` and `DEBUG_API_ENABLED=true`. **No authentication at all.** Responses use the normal envelope. **All four are unused by current clients.** They call chat-pipeline internals directly.

| Method and path | Body | 200 `data` |
|---|---|---|
| POST `/api/debug/preprocess` | `query` string 1–10000 (req) | `{ "result": { "originalQuery", "normalizedQuery", "semanticTokens": string[] }, "processors": string[], "stageCount": n, "executionTimeMs": n }` |
| POST `/api/debug/prompt` | `query` (req, 1–10000); `topK` int 1–20 (optional, **accepted but unused**); `conversation` ≤ 20 × `{ role: "user"\|"assistant", content: 1–10000 }` (optional) | `{ "matchedMovies": [{ movieId, title, year, typo }], "relevant": bool, "estimatedTokens": n, "historyMessages": n, "references": [{ ref, kind: "chunk"\|"fact", movieTitle, section? }] }` |
| POST `/api/debug/generate` | `systemPrompt` 1–100000 (req); `userPrompt` 1–100000 (req); `history` ≤ 20 items as above (default []); `estimatedTokens` int ≥ 0 (req) | `{ "model", "provider", "generationTimeMs", "inputTokens", "outputTokens" }` (this calls the real LLM) |
| POST `/api/debug/postprocess` | `generation`: `{ response ≤ 100000, model, provider, inputTokens, outputTokens, generationTimeMs, finishReason: "stop"\|"length" }` (req); `metadata` object (optional) | `{ "responseLength": n, "processingTimeMs": n }` |

Infrastructure endpoints outside the prefix (`/health/live`, `/health/ready`, `/docs`) are also not called by either client.

---

## 9. Admin feature map (for the feature-flagged Next.js admin section)

Admin client routes: `/` overview, `/ingestion`, `/history`, `/cache`, `/documents`, `/migration`, `/movies[/:type/:id]`, `/chat`. Every page sits behind the login gate, which checks for an ADMIN or SUPER_ADMIN role in the decoded token.

| Former page (nav label) | Endpoints | What it shows and does |
|---|---|---|
| **Login** | `POST /auth/login` (`deviceName: "Admin Studio"`), `POST /auth/logout` (if the user lacks the role), `POST /auth/refresh` (on 401) | Email and password form. Rejects non-admin accounts on the client side. Tokens live in localStorage under `moviechat_admin_*`. Logout in the layout calls `POST /auth/logout {allDevices:false}`. |
| **Overview** | `GET /admin/overview` | Four metric cards: Documents (`documents`), Vector chunks (`chunks`), Pipeline runs (`jobs`), Needs attention (`failed`). A "Recent pipeline activity" table from `recent` (file name or `#id`, status badge, `percentage`, `createdAt`). Buttons navigate to other pages. |
| **Wikipedia ingestion** | `GET /admin/etl/jobs?limit=100`, `GET /admin/etl/jobs/:id`, `POST /admin/etl/jobs/start`, `POST /admin/etl/jobs/:id/pause`, `.../resume`, `.../cancel`, `DELETE /admin/etl/jobs/:id` | Pick a CSV, validate it in the browser (manifest rules in 7.3), show a preview table (title, year, IMDb id, validation). Confirm, then upload. A jobs table (status, progress, current document, processed/total, failed, elapsed, ETA, started, finished, actions). A detail panel for the selected job with pause, resume and cancel, a per-movie status table from `result.movies` (movie, status, chunks, time, failure reason), and structured logs from `logs`. Polls both list and detail every 2 s while any job is PENDING, RUNNING or PAUSED. |
| **Ingestion history** | `GET /admin/etl/jobs?limit=100`, `GET /admin/jobs/:id/logs/download` | A read-only table of all runs (file, status, started, total, processed, failed, `result.totalChunks`, elapsed) with a per-row log download. |
| **KB migration** (Knowledge base migration) | `GET /admin/knowledge-base/transfers` (2 s poll), `POST /admin/knowledge-base/export`, `POST /admin/knowledge-base/import` (`file` + `mode`), `GET /admin/knowledge-base/exports/:id/download`, `DELETE /admin/knowledge-base/transfers/:id` | Export card (start an export). Import card (drop a `.dump`/`.backup` file, choose Merge or Replace, confirm with a stronger warning for Replace). Transfer history table with progress, stage, download for finished exports, and delete. Shows short-lived notices. |
| **Wikipedia cache** (Cache) | `GET /admin/etl/cache-status` | Three metric cards (Articles, Cached responses, Last ingestion). A searchable "Latest article revisions" table (title, page id, revision id, updated). |
| **Knowledge base** (Documents) | `GET /admin/documents?limit=100` | A searchable, selectable table: title and source URI, status, source type, chunk count, created, and an open-source link. Only the first 100 rows are loaded; `meta.total` is ignored. |
| **Movie explorer** (Movies) | `GET /movies/trending?window=week`, `GET /movies/search?q=`, `GET /movies/:type/:id` | A poster grid (trending, or search results, with persons filtered out). A detail view (backdrop, title, tagline, rating, year, runtime, overview, genres). |
| **Chat playground** (Chat) | `POST /conversations` (title = first 60 characters), `POST /chat/:id/stream` | A minimal chat on the admin's own account. Status text goes Thinking, then Writing answer, then Ready. It appends `token` and throws on `error`. It doesn't load history or show sources. "New chat" resets the local state. |

---

## 10. Migration notes (target: Next.js + Firebase, chat pipeline as a microservice)

| Area | Endpoints | Goes to | Notes |
|---|---|---|---|
| Auth | `/auth/register`, `/login`, `/refresh`, `/logout` | **Next.js / Firebase Auth** | Firebase ID tokens replace the JWT pair, device sessions, refresh rotation and reuse detection. Roles (ADMIN / SUPER_ADMIN) become custom claims. The admin feature flag should check the claim on the server, not just in the UI. `authRateLimit` behaviour has to be recreated if wanted. |
| Conversations CRUD | `POST/GET /conversations`, `GET/DELETE /conversations/:id`, `PATCH …/archive` | **Next.js / Firestore** (candidate) | `users/{uid}/conversations/{id}` with a `messages` subcollection. Keep the soft-delete and `status` semantics, ordering by `updatedAt` desc, and cursor paging. Message docs need `role`, `content`, `model`, `sources[{id,title,uri,score}]`, `metadata` (4.5), `createdAt`. |
| Chat stream | `POST /chat/:conversationId/stream` | **Chat microservice** (everything under `services/chat/`) | Today `ConversationService.respond` mixes persistence (load history, `commitTurn`, turn lock) with the pipeline. Decide whether the microservice stays stateless (Next.js sends the last 12 messages as `history`, receives the outcome and writes Firestore) or writes Firestore itself. The SSE event contract (section 4) can be kept as is. The per-conversation Redis lock needs an equivalent. |
| Knowledge search | `GET /search` | **Chat microservice** (it uses the embeddings and vector store) | Unused by current clients. Candidate to drop. |
| Movies (TMDB proxy) | `/movies/*` | **Next.js** (route handlers or server components) | A stateless proxy. Keep `TMDB_API_TOKEN` on the server and replace the Redis cache with Next.js fetch caching. Only search, trending and details are used today, and only by the admin. |
| Admin: ingestion, documents, cache, KB migration, generic jobs | `/admin/*` | **Stays with the knowledge/RAG backend** (Postgres + pgvector + BullMQ workers), so it most likely goes with the chat microservice or a sibling ingestion service | These operate on the vector database the pipeline reads. Firestore can't host them. The Next.js admin section would call them through the microservice with Firebase-verified admin claims. Multipart uploads (10 MB CSV, up to 2 GiB archives) and file downloads must keep streaming through whatever proxy sits in front. |
| Debug | `/api/debug/*` | **Chat microservice** (dev only) | Pipeline internals. Unused by clients. |
| Health / docs | `/health/live`, `/health/ready`, `/docs` | each service keeps its own | |

### Endpoints unused by both current clients

- `PATCH /conversations/:id/archive`
- `GET /movies/popular`, `/movies/upcoming`, `/movies/top-rated`, `/movies/genres`, `/movies/person/:id`, `/movies/:type/:id/recommendations`
- `GET /search`
- `POST /admin/jobs`, `GET /admin/jobs`, `POST /admin/jobs/:id/retry`, `GET /admin/jobs/:id/logs`, `POST /admin/jobs/:id/pause`, `POST /admin/jobs/:id/resume`, `DELETE /admin/jobs/:id`
- `GET /admin/etl/history`, `POST /admin/etl/import`
- `GET /admin/knowledge-base/transfers/:id`
- All 4 `/api/debug/*` routes
- (infrastructure) `/health/live`, `/health/ready`, `/docs`

### Open points / could not be determined from the code

- The exact `metadata` keys on knowledge chunks and documents (they depend on ingestion).
- Whether a cancelled ingestion's `result` JSON carries `cancelled: true` (the worker returns it to BullMQ; `markCancelled` was not traced).
- Frontend-only fields (`blocks`, `layer`, events `content`, `structured`, `response`) have no backend counterpart. They look like leftovers.

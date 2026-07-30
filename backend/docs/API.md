# Backend API

The API runs at `http://localhost:4000`. Most routes use the `/api/v1` prefix.
Interactive OpenAPI documentation is available at `/docs`.

Successful JSON responses use:

```json
{ "success": true, "data": {} }
```

Errors include a stable request ID:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Readable explanation",
    "requestId": "request-id"
  }
}
```

## Public routes

| Method and path                                | Purpose                 |
| ---------------------------------------------- | ----------------------- |
| `GET /health/live`                             | Liveness check          |
| `POST /api/v1/auth/register`                   | Create an account       |
| `POST /api/v1/auth/login`                      | Sign in                 |
| `POST /api/v1/auth/refresh`                    | Rotate tokens           |
| `GET /api/v1/movies/search`                    | Search movies           |
| `GET /api/v1/movies/trending`                  | Trending titles         |
| `GET /api/v1/movies/popular`                   | Popular titles          |
| `GET /api/v1/movies/upcoming`                  | Upcoming titles         |
| `GET /api/v1/movies/top-rated`                 | Top-rated titles        |
| `GET /api/v1/movies/genres`                    | Movie genres            |
| `GET /api/v1/movies/:type/:id`                 | Movie or TV details     |
| `GET /api/v1/movies/:type/:id/recommendations` | Related titles          |
| `GET /api/v1/movies/person/:id`                | Person details          |
| `GET /api/v1/search`                           | Search stored knowledge |

## Authenticated routes

Send the access token with every protected request:

```http
Authorization: Bearer <access-token>
```

| Method and path                            | Purpose                         |
| ------------------------------------------ | ------------------------------- |
| `POST /api/v1/auth/logout`                 | End a session                   |
| `GET /api/v1/users/me`                     | Current user                    |
| `PATCH /api/v1/users/me`                   | Update current user             |
| `GET /api/v1/users/me/sessions`            | Active sessions                 |
| `POST /api/v1/conversations`               | Create a conversation           |
| `GET /api/v1/conversations`                | List conversations              |
| `GET /api/v1/conversations/:id`            | Conversation details            |
| `PATCH /api/v1/conversations/:id/archive`  | Archive a conversation          |
| `DELETE /api/v1/conversations/:id`         | Delete a conversation           |
| `POST /api/v1/chat/:conversationId/stream` | Stream a chat response with SSE |

Chat streaming emits status, intent, sources, structured content, token,
completion, and error events.

## Administrator routes

All `/api/v1/admin/*` routes require `ADMIN` or `SUPER_ADMIN`.

| Method and path                            | Purpose                               |
| ------------------------------------------ | ------------------------------------- |
| `GET /api/v1/admin/overview`               | Dashboard summary                     |
| `GET /api/v1/admin/jobs`                   | List generic background jobs          |
| `POST /api/v1/admin/jobs`                  | Queue a generic background job        |
| `GET /api/v1/admin/documents`              | List knowledge documents              |
| `GET /api/v1/admin/etl/jobs`               | List persistent ingestion jobs        |
| `GET /api/v1/admin/etl/jobs/:id`           | Job progress, result, and recent logs |
| `POST /api/v1/admin/etl/jobs/start`        | Upload a CSV and start ingestion      |
| `POST /api/v1/admin/etl/jobs/:id/pause`    | Pause after the current document      |
| `POST /api/v1/admin/etl/jobs/:id/resume`   | Resume a paused ingestion             |
| `POST /api/v1/admin/etl/jobs/:id/cancel`   | Cancel after the current document     |
| `DELETE /api/v1/admin/etl/jobs/:id`        | Delete terminal job history and logs  |
| `GET /api/v1/admin/jobs/:id/logs/download` | Download ingestion logs               |
| `GET /api/v1/admin/etl/cache-status`       | Ingestion cache status                |
| `GET /api/v1/admin/knowledge-base/transfers` | List export and import jobs         |
| `GET /api/v1/admin/knowledge-base/transfers/:id` | Transfer progress and status   |
| `DELETE /api/v1/admin/knowledge-base/transfers/:id` | Delete terminal transfer history and its archive |
| `POST /api/v1/admin/knowledge-base/export` | Create a knowledge-only archive      |
| `POST /api/v1/admin/knowledge-base/import` | Import an archive in merge or replace mode |
| `GET /api/v1/admin/knowledge-base/exports/:id/download` | Download a completed export |

The older `/admin/etl/import`, `/admin/etl/history`, and generic ETL control
routes remain compatibility aliases. New admin clients should use
`/admin/etl/jobs`.

Knowledge-base imports use `multipart/form-data` with a `file` field containing
a `.dump` or `.backup` archive and a `mode` field set to `MERGE` or `REPLACE`.
Exports and imports run on the worker; poll the transfer endpoint for progress.
See [Knowledge-base migration](KNOWLEDGE_BASE_MIGRATION.md).

See [Chat pipeline](CHAT_PIPELINE.md) for development-only debug routes.

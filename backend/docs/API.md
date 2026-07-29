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

| Method and path                            | Purpose                     |
| ------------------------------------------ | --------------------------- |
| `GET /api/v1/admin/overview`               | Dashboard summary           |
| `GET /api/v1/admin/jobs`                   | List jobs                   |
| `POST /api/v1/admin/jobs`                  | Queue a job                 |
| `POST /api/v1/admin/jobs/:id/retry`        | Retry a job                 |
| `POST /api/v1/admin/jobs/:id/pause`        | Pause a job                 |
| `POST /api/v1/admin/jobs/:id/resume`       | Resume a job                |
| `DELETE /api/v1/admin/jobs/:id`            | Delete a job                |
| `GET /api/v1/admin/jobs/:id/logs`          | View job logs               |
| `GET /api/v1/admin/jobs/:id/logs/download` | Download job logs           |
| `GET /api/v1/admin/documents`              | List knowledge documents    |
| `GET /api/v1/admin/etl/history`            | Ingestion history           |
| `GET /api/v1/admin/etl/cache-status`       | Ingestion cache status      |
| `POST /api/v1/admin/etl/import`            | Upload a CSV movie manifest |

See [Chat pipeline](CHAT_PIPELINE.md) for development-only debug routes.

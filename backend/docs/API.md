# API

All endpoints use `/api/v1`. Successful JSON has `{ "success": true, "data": ... }`; failures have `{ "success": false, "error": { "code", "message", "requestId" } }`.

- `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`
- `GET|PATCH /users/me`, `GET /users/me/sessions`
- `POST|GET /conversations`, `GET|DELETE /conversations/:id`, `PATCH /conversations/:id/archive`
- `POST /chat/:conversationId/stream` (SSE events: `status`, `sources`, `token`, `done`, `error`)
- `GET /movies/search|trending|popular|upcoming|genres`
- `GET /movies/:type/:id`, `GET /movies/:type/:id/recommendations`, `GET /movies/person/:id`
- `GET /search?q=...&topK=8&sourceType=...`
- `POST /admin/jobs` (ADMIN/SUPER_ADMIN)

Use `Authorization: Bearer <accessToken>` for protected routes. Interactive OpenAPI documentation is served at `/docs`.

# Deploy the backend on one Ubuntu VPS

This is the MovieChat `v1.0.0` release-candidate deployment. It runs the API,
worker, PostgreSQL, and Redis on one server with Docker Compose. The frontend
and admin applications are not included.

You do not need Kubernetes, a container registry, or a CI deployment system.

## What Compose starts

| Service    | Host binding     | Container port | Purpose                                 |
| ---------- | ---------------- | -------------- | --------------------------------------- |
| `api`      | `127.0.0.1:4000` | `4000`         | MovieChat HTTP API                      |
| `worker`   | None             | None           | BullMQ background jobs                  |
| `postgres` | None             | `5432`         | PostgreSQL 17 with pgvector             |
| `redis`    | None             | `6379`         | Persistent queues, cache, and job state |

The API is reachable only through the VPS loopback interface. PostgreSQL,
Redis, and the worker are available only on the private Compose network.
Caddy is the only public service and forwards HTTPS traffic to
`127.0.0.1:4000`.

Local `pnpm dev` uses `docker-compose.dev.yml` automatically to publish the
database services on loopback for host-based development. The VPS commands in
this guide use only `docker-compose.yml`, so those ports remain unpublished.

PostgreSQL, Redis, and knowledge-base transfer archives use named Docker
volumes. The API applies pending Prisma
migrations and creates the configured default admin, if absent, before it
starts. Existing admin accounts are never overwritten. Intent, emotion, and
retrieval embedding models are downloaded during the image build and loaded
from the image at runtime.

## 1. Install software on Ubuntu

Install:

- Git
- Docker Engine
- the Docker Compose plugin

Follow Docker's official Ubuntu installation instructions. Confirm both
commands work:

```bash
docker --version
docker compose version
```

Add your account to Docker's `docker` group if you do not want to use `sudo`.
Log out and back in after changing group membership.

## 2. Clone the repository

```bash
git clone https://github.com/Tusharhotbit123/moviechat.git
cd moviechat/backend
```

## 3. Configure the environment

```bash
cp .env.example .env
nano .env
```

At minimum, replace:

- `JWT_ACCESS_SECRET`
- `JWT_REFRESH_SECRET`
- `POSTGRES_PASSWORD`
- `GROQ_API_KEY`
- `CORS_ORIGINS`
- the contact address in `MEDIAWIKI_USER_AGENT`
- `ADMIN_SEED_EMAIL`
- `ADMIN_SEED_PASSWORD`

Generate JWT secrets with:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Use a URL-safe PostgreSQL password. The container constructs `DATABASE_URL`
from `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB`.

Compose enables readable request-cycle logging by default:

- `LOG_PRETTY=true` renders colored, indented stage blocks.
- `LOG_REQUEST_CYCLE_ONLY=true` suppresses routine informational noise.
- `DEBUG_PIPELINE=true` shows the request from `REQUEST START` through
  `REQUEST COMPLETE`.

Every API log message includes `[api:4000]`. Worker errors include
`[worker:no-host-port]`, making it explicit that the worker does not listen on
a network port.

All application logs go to stdout and stderr. Docker's logging driver collects
them; the containers do not create log files or require a log volume. Health
probes are never printed as request logs, while errors remain visible. Follow
the formatted output with:

```bash
docker compose logs -f api worker
```

On every API container start, Compose waits for PostgreSQL, the entrypoint
applies migrations, and then runs the compiled admin seed before starting the
server. Startup logs report either `Admin user created.` or
`Admin user already exists.` The seed never changes an existing user's
password or profile.

## 4. Start the backend

```bash
docker compose up -d --build
```

The first build downloads Node dependencies and the local analysis and
embedding models, so it takes longer than later builds.

Check status:

```bash
docker compose ps
docker compose logs -f api worker
```

Both `api` and `worker` should become `healthy`. Verify the API:

```bash
curl http://127.0.0.1:4000/health/live
curl http://127.0.0.1:4000/health/ready
```

Expected responses:

```json
{"status":"ok"}
{"status":"ready"}
```

## 5. Stop the backend

```bash
docker compose down
```

This preserves PostgreSQL and Redis data. To remove the data too, use
`docker compose down --volumes` only when permanent data deletion is intended.

## 6. Update the deployment

```bash
git pull
docker compose up -d --build
```

Compose rebuilds changed layers, applies pending migrations, and replaces the
API and worker gracefully.

## Useful commands

```bash
# Show all service health
docker compose ps

# Follow backend logs
docker compose logs -f api worker

# Restart only application processes
docker compose restart api worker

```

## Network exposure

The API is fixed to `127.0.0.1:4000`; it is not reachable directly from the
internet. PostgreSQL and Redis do not publish host ports. Use `docker compose
exec postgres psql ...` or `docker compose exec redis redis-cli` for local
administration.

Install the host-managed HTTPS proxy using the
[Caddy deployment guide](deployment/caddy.md). Caddy is the only process that
listens publicly on ports 80 and 443.

## Backups

The named volumes are:

- `moviechat_postgres_data`
- `moviechat_redis_data`
- `moviechat_kb_transfers`

Back up PostgreSQL regularly. Redis persistence is enabled with append-only
files, but Redis is not a replacement for the PostgreSQL backup.
The transfer volume stores generated and uploaded knowledge-base archives
shared by the API and worker. The admin **KB migration** page can create a
portable knowledge-only backup for another MovieChat installation.

## Troubleshooting

### API remains unhealthy

```bash
docker compose logs api
docker compose ps
```

Common causes are an invalid Groq key configuration, JWT secrets shorter than
32 characters, an invalid PostgreSQL password, or model download failure during
the build.

### Worker remains unhealthy

```bash
docker compose logs worker
docker compose exec worker node dist/workers/bullmq/healthcheck.js
```

The worker probe checks both PostgreSQL and Redis.

### Start again from empty local data

This permanently deletes the Compose database and Redis volumes:

```bash
docker compose down --volumes
docker compose up -d --build
```

Do not run this on a server whose data must be retained.

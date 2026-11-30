# syntax=docker/dockerfile:1.7

ARG NODE_VERSION=22.22.0
ARG PNPM_VERSION=11.9.0

FROM node:${NODE_VERSION}-bookworm-slim AS base

ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH="${PNPM_HOME}:${PATH}"
ENV ONNXRUNTIME_NODE_INSTALL=skip

RUN corepack enable \
  && corepack prepare "pnpm@${PNPM_VERSION}" --activate \
  && apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace/backend

FROM postgres:17-bookworm AS postgres-client

FROM base AS dependencies

COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml ./

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile

FROM dependencies AS build

COPY backend/prisma ./prisma
RUN pnpm prisma:generate

COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src

RUN pnpm build

FROM dependencies AS production-dependencies

ENV NODE_ENV=production

COPY backend/prisma ./prisma

RUN pnpm prune --prod \
  && pnpm prisma:generate

FROM base AS runtime

ARG VERSION=1.0.0

LABEL org.opencontainers.image.title="MovieChat Backend" \
  org.opencontainers.image.description="MovieChat chat microservice" \
  org.opencontainers.image.version="${VERSION}" \
  org.opencontainers.image.source="https://github.com/Tusharhotbit123/moviechat"

ENV NODE_ENV=production
ENV PORT=4000
ENV MODEL_ROOT=/app/backend/models

WORKDIR /app/backend

COPY --from=postgres-client /usr/lib/postgresql/17/bin/pg_dump /usr/local/bin/pg_dump
COPY --from=postgres-client /usr/lib/postgresql/17/bin/pg_restore /usr/local/bin/pg_restore
COPY --from=postgres-client /usr/lib/postgresql/17/bin/psql /usr/local/bin/psql
COPY --from=postgres-client /usr/lib/x86_64-linux-gnu/libpq.so.5 /usr/lib/x86_64-linux-gnu/libpq.so.5

RUN apt-get update \
  && apt-get install --yes --no-install-recommends \
    libgssapi-krb5-2 \
    libldap-2.5-0 \
    liblz4-1 \
    libreadline8 \
    libzstd1 \
    zlib1g \
  && rm -rf /var/lib/apt/lists/*

COPY --from=production-dependencies --chown=node:node \
  /workspace/backend/node_modules ./node_modules
COPY --from=build --chown=node:node /workspace/backend/dist ./dist
COPY --from=build --chown=node:node /workspace/backend/prisma ./prisma
# Local models (MiniLM embeddings + intent), not in git: present in backend/models at build time.
COPY --chown=node:node backend/models ./models
COPY --from=production-dependencies --chown=node:node \
  /workspace/backend/package.json ./package.json

USER node

EXPOSE 4000

# RUN_MIGRATIONS=true applies pending Prisma migrations before the server starts.
CMD ["sh", "-c", "if [ \"${RUN_MIGRATIONS:-false}\" = true ]; then ./node_modules/.bin/prisma migrate deploy; fi && exec node dist/server.js"]

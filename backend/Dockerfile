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
COPY packages/csv-manifest/package.json ../packages/csv-manifest/package.json
COPY packages/csv-manifest/index.js packages/csv-manifest/index.d.ts ../packages/csv-manifest/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile

FROM dependencies AS models

COPY backend/scripts/download-models.ts ./scripts/download-models.ts
COPY backend/src/services/query-understanding/local-model-files.ts \
  ./src/services/query-understanding/local-model-files.ts

RUN pnpm download-models

FROM dependencies AS build

COPY backend/prisma ./prisma
RUN pnpm prisma:generate

COPY backend/tsconfig.json backend/tsconfig.build.json backend/tsconfig.seed.json ./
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
  org.opencontainers.image.description="MovieChat API and background worker" \
  org.opencontainers.image.version="${VERSION}" \
  org.opencontainers.image.source="https://github.com/Tusharhotbit123/moviechat"

ENV NODE_ENV=production
ENV PORT=4000
ENV MODEL_ROOT=/app/backend/models
ENV LOG_FILE_ENABLED=false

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
COPY --from=models --chown=node:node /workspace/backend/models ./models
COPY --from=production-dependencies --chown=node:node \
  /workspace/backend/package.json ./package.json
COPY --from=production-dependencies --chown=node:node \
  /workspace/packages /app/packages
COPY --chown=node:node --chmod=755 backend/docker-entrypoint.sh \
  /usr/local/bin/moviechat-entrypoint

USER node

EXPOSE 4000

ENTRYPOINT ["moviechat-entrypoint"]
CMD ["node", "dist/server.js"]

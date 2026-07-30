#!/bin/sh
set -eu

if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  echo "Applying database migrations..."
  ./node_modules/.bin/prisma migrate deploy
  echo "Seeding default admin..."
  node dist/prisma/seed-admin.js
fi

exec "$@"

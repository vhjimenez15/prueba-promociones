#!/bin/sh
set -e

echo "▶ Aplicando migraciones..."
pnpm exec prisma migrate deploy

if [ "${SEED_ON_START:-true}" = "true" ]; then
  echo "▶ Cargando datos de referencia (seed idempotente)..."
  pnpm exec prisma db seed
fi

echo "▶ Iniciando API..."
exec node dist/main.js

#!/usr/bin/env bash
set -euo pipefail

: "${SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL:?Set an owner connection on a disposable Neon migration branch.}"
: "${SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID:?Set the pinned disposable migration endpoint ID.}"
if [[ -n "${NEON_DATABASE_URL:-}" && "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" == "$NEON_DATABASE_URL" ]]; then
  echo "Refusing to apply enterprise migrations to NEON_DATABASE_URL." >&2
  exit 1
fi
if [[ -n "${DATABASE_URL:-}" && "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" == "$DATABASE_URL" ]]; then
  echo "Refusing to apply enterprise migrations to DATABASE_URL." >&2
  exit 1
fi
if [[ "${SOLVEX_NEON_ISOLATION_TEST_CONFIRM:-}" != "DISPOSABLE_NEON_BRANCH_ONLY" ]]; then
  echo "Refusing to apply enterprise migrations without DISPOSABLE_NEON_BRANCH_ONLY." >&2
  exit 2
fi
if [[ ! "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" =~ ^postgres(ql)?://[^/@:]+(:[^/@]*)?@([^/:?]+)(:[0-9]+)?/[^?]+ ]]; then
  echo "BLOCKED: expected a Neon PostgreSQL connection URL." >&2
  exit 2
fi
host="${BASH_REMATCH[3]}"
endpoint_id="${host%%.*}"
endpoint_id="${endpoint_id%-pooler}"
echo "Detected disposable migration endpoint ID: ${endpoint_id}; expected: ${SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID}"
if [[ "$host" != *.neon.tech || "$endpoint_id" != "$SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID" ]]; then
  echo "BLOCKED: migration endpoint does not match the pinned disposable endpoint." >&2
  exit 2
fi
command -v psql >/dev/null || { echo "psql is required." >&2; exit 2; }

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
psql "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" \
  --no-psqlrc --set=ON_ERROR_STOP=1 \
  --file=scripts/verify_enterprise_migrations.sql

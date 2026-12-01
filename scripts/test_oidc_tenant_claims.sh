#!/usr/bin/env bash
set -euo pipefail

: "${SOLVEX_NEON_OIDC_LIFECYCLE_DATABASE_URL:?Set a dedicated disposable OIDC lifecycle database URL.}"
: "${SOLVEX_NEON_OIDC_LIFECYCLE_ENDPOINT_ID:?Set the pinned OIDC lifecycle endpoint ID.}"
if [[ "${SOLVEX_NEON_ISOLATION_TEST_CONFIRM:-}" != "DISPOSABLE_NEON_BRANCH_ONLY" ]]; then
  echo "Refusing to run OIDC lifecycle tests without disposable-target confirmation." >&2
  exit 2
fi
if [[ ! "$SOLVEX_NEON_OIDC_LIFECYCLE_DATABASE_URL" =~ ^postgres(ql)?://[^/@:]+(:[^/@]*)?@([^/:?]+)(:[0-9]+)?/[^?]+ ]]; then
  echo "BLOCKED: expected a Neon PostgreSQL OIDC lifecycle URL." >&2
  exit 2
fi
host="${BASH_REMATCH[3]}"
endpoint_id="${host%%.*}"
if [[ "$host" != *.neon.tech || "$endpoint_id" != "$SOLVEX_NEON_OIDC_LIFECYCLE_ENDPOINT_ID" ]]; then
  echo "BLOCKED: OIDC lifecycle endpoint does not match its pinned disposable endpoint." >&2
  exit 2
fi
if [[ -n "${NEON_DATABASE_URL:-}" && "$SOLVEX_NEON_OIDC_LIFECYCLE_DATABASE_URL" == "$NEON_DATABASE_URL" ]]; then
  echo "Refusing to run OIDC lifecycle tests against NEON_DATABASE_URL." >&2
  exit 1
fi
if [[ -n "${DATABASE_URL:-}" && "$SOLVEX_NEON_OIDC_LIFECYCLE_DATABASE_URL" == "$DATABASE_URL" ]]; then
  echo "Refusing to run OIDC lifecycle tests against DATABASE_URL." >&2
  exit 1
fi
command -v psql >/dev/null || { echo "psql is required." >&2; exit 2; }
psql "$SOLVEX_NEON_OIDC_LIFECYCLE_DATABASE_URL" --no-psqlrc --set=ON_ERROR_STOP=1 -f packages/db/migrations/0001_oidc_signed_tenant_sessions.sql
psql "$SOLVEX_NEON_OIDC_LIFECYCLE_DATABASE_URL" --no-psqlrc --set=ON_ERROR_STOP=1 -f scripts/test_oidc_tenant_claims.sql

#!/usr/bin/env bash
set -euo pipefail

test_database_url="${SOLVEX_NEON_ISOLATION_TEST_ROLE_DATABASE_URL:-${SOLVEX_NEON_ISOLATION_TEST_DATABASE_URL:-}}"
if [[ -z "$test_database_url" ]]; then
  echo "BLOCKED: signed tenant isolation proof not run. Set SOLVEX_NEON_ISOLATION_TEST_ROLE_DATABASE_URL (or the legacy SOLVEX_NEON_ISOLATION_TEST_DATABASE_URL)." >&2
  exit 2
fi
if [[ -z "${SOLVEX_NEON_ISOLATION_TEST_ENDPOINT_ID:-}" ]]; then
  echo "BLOCKED: signed tenant isolation proof not run. Missing SOLVEX_NEON_ISOLATION_TEST_ENDPOINT_ID." >&2
  exit 2
fi

# Attest the Neon endpoint ID before psql. Never print the URL or credentials.
if [[ ! "$test_database_url" =~ ^postgres(ql)?://[^/@:]+(:[^/@]*)?@([^/:?]+)(:[0-9]+)?/[^?]+ ]]; then
  echo "BLOCKED: expected a Neon PostgreSQL connection URL." >&2
  exit 2
fi
host="${BASH_REMATCH[3]}"
endpoint_id="${host%%.*}"
endpoint_id="${endpoint_id%-pooler}"
if [[ "$host" != *.neon.tech || "$endpoint_id" != "$SOLVEX_NEON_ISOLATION_TEST_ENDPOINT_ID" ]]; then
  echo "BLOCKED: test database endpoint does not match the pinned disposable endpoint." >&2
  exit 2
fi

# This disposable Neon compute has pooling disabled. Strip the optional
# -pooler hostname label so PostgreSQL authenticates the named role directly.
direct_url="${SOLVEX_NEON_ISOLATION_TEST_DATABASE_URL/-pooler./.}"
if [[ "$direct_url" == "$test_database_url" && "$host" == *-pooler.* ]]; then
  echo "BLOCKED: failed to normalize the Neon pooler hostname." >&2
  exit 2
fi

command -v psql >/dev/null || { echo "psql is required." >&2; exit 2; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
psql "$direct_url" --no-psqlrc --set=ON_ERROR_STOP=1 --file=scripts/verify_enterprise_tenant_isolation_signed.sql

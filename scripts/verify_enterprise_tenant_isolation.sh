#!/usr/bin/env bash
# Proves forced RLS on the enterprise schema with two disposable tenants.
# Refuses to run unless the operator points it at a non-production branch.
set -euo pipefail
: "${SOLVEX_ENTERPRISE_DATABASE_URL:?Set the disposable enterprise database URL}"
if [[ "${SOLVEX_ENTERPRISE_ISOLATION_TEST_CONFIRM:-}" != "DISPOSABLE_ENTERPRISE_ONLY" ]]; then
  echo "Refusing to run: set SOLVEX_ENTERPRISE_ISOLATION_TEST_CONFIRM=DISPOSABLE_ENTERPRISE_ONLY" >&2
  exit 2
fi
command -v psql >/dev/null || { echo "psql is required." >&2; exit 2; }
psql "$SOLVEX_ENTERPRISE_DATABASE_URL" --no-psqlrc --set=ON_ERROR_STOP=1 \
  --file=scripts/verify_enterprise_tenant_isolation.sql

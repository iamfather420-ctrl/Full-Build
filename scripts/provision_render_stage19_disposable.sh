#!/usr/bin/env bash
set -Eeuo pipefail

# Stage 19 Render-only bootstrap. This provisions the existing enterprise
# schema and the isolated CI identity on the named disposable Render database.
# It never reads or changes production worker/database environment variables.

: "${SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL:?Set the rotated Render disposable database URL as a protected secret}"
: "${SOLVEX_STAGE19_RENDER_ISOLATION_ROLE_PASSWORD:?Set a unique temporary password for solvex_ci_isolation as a protected secret}"
: "${SOLVEX_STAGE19_RENDER_DISPOSABLE_CONFIRM:?Explicit disposable-target confirmation is required}"

if [[ "${SOLVEX_STAGE19_RENDER_DISPOSABLE_CONFIRM}" != "DISPOSABLE_RENDER_STAGE19_ONLY" ]]; then
  echo "REFUSED: confirmation must be DISPOSABLE_RENDER_STAGE19_ONLY" >&2
  exit 2
fi
if [[ "${SOLVEX_ENV:-}" == "production" ]]; then
  echo "REFUSED: Stage 19 provisioning is never permitted in production" >&2
  exit 2
fi
if [[ "${SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL}" == *"***"* ]]; then
  echo "REFUSED: database URL is masked or incomplete" >&2
  exit 2
fi
if [[ "${SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL}" != *"dpg-dcg6eqrl550s73eg4uvg-a"* ]]; then
  echo "REFUSED: connection URL does not identify the approved Render Postgres resource" >&2
  exit 3
fi
if [[ "${SOLVEX_STAGE19_RENDER_ISOLATION_ROLE_PASSWORD}" == *$'\n'* ]]; then
  echo "REFUSED: role password must be a single line" >&2
  exit 2
fi
command -v psql >/dev/null 2>&1 || {
  echo "psql is required (install postgresql-client)." >&2
  exit 2
}

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DB_NAME="$(psql "$SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL" -X -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()' | tr -d '[:space:]')"
if [[ "$DB_NAME" != "solvex_stage19_disposable_isolation" ]]; then
  echo "REFUSED: connected database name does not match the approved disposable Stage 19 target" >&2
  exit 3
fi

# The test identity is deliberately separate from the database owner. It is
# LOGIN, non-superuser, non-owner, non-BYPASSRLS, and cannot create roles/dbs.
psql "$SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 \
  <<'SQL'
\getenv role_password SOLVEX_STAGE19_RENDER_ISOLATION_ROLE_PASSWORD
SELECT format(
  'CREATE ROLE solvex_ci_isolation WITH LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
  :'role_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_ci_isolation')
\gexec

SELECT format(
  'ALTER ROLE solvex_ci_isolation WITH LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
  :'role_password'
)
\gexec
SQL

# Apply only the canonical additive enterprise migrations required by the
# signed tenant-isolation fixture (nine tables). No public/production schema
# migrations and no worker activation are performed here.
for migration in \
  packages/db/migrations/0005_enterprise_problem_intake.sql \
  packages/db/migrations/0006_enterprise_solution_jobs.sql \
  packages/db/migrations/0007_enterprise_worker_dispatch_nonces.sql \
  packages/db/migrations/0008_enterprise_independent_verifier.sql
do
  echo "APPLYING_DISPOSABLE_MIGRATION=$migration"
  psql "$SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 --file="$migration"
done

echo "APPLYING_DISPOSABLE_SIGNED_TENANT_TEST_HELPERS"
psql "$SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 \
  --file=scripts/provision_disposable_signed_tenant_test.sql

# Verify only the disposable database's expected role/table/RLS inventory.
psql "$SOLVEX_STAGE19_RENDER_ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 <<'SQL'
DO $verify$
DECLARE
  table_count integer;
  role_ok boolean;
BEGIN
  SELECT count(*) INTO table_count
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'solvex_enterprise'
     AND c.relname IN (
       'problem_submissions','problem_reviews','solution_jobs',
       'solution_job_reviews','solution_job_stage_evidence',
       'worker_dispatch_nonces','solution_job_artifacts',
       'solution_job_verifications','verifier_attestation_nonces'
     )
     AND c.relkind IN ('r','p')
     AND c.relrowsecurity AND c.relforcerowsecurity;
  SELECT (r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls
          AND NOT r.rolcreaterole AND NOT r.rolcreatedb
          AND NOT EXISTS (
            SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid
          ))
    INTO role_ok
    FROM pg_roles r WHERE r.rolname = 'solvex_ci_isolation';
  IF table_count <> 9 THEN
    RAISE EXCEPTION 'Expected nine forced-RLS enterprise tables; found %', table_count;
  END IF;
  IF role_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'solvex_ci_isolation is missing or overprivileged';
  END IF;
  RAISE NOTICE 'RENDER_STAGE19_DISPOSABLE_PROVISIONING=PASS forced_rls_tables=% test_role=least_privilege', table_count;
END
$verify$;
SQL

echo "RENDER_STAGE19_DISPOSABLE_PROVISIONING=PASS"

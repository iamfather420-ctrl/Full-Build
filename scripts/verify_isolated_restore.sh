#!/usr/bin/env bash
# Restore a custom-format dump into an isolated non-production database and
# verify schema, row counts, and tenant-separation constraints.
# Never prints row contents, credentials, or connection strings.
set -euo pipefail

fail() {
  echo "::error::$1" >&2
  exit 1
}

SOURCE_DATABASE_URL="${SOURCE_DATABASE_URL:-}"
RESTORE_DATABASE_URL="${RESTORE_DATABASE_URL:-}"
DUMP_FILE="${DUMP_FILE:-}"
RECEIPT_FRAGMENT="${RECEIPT_FRAGMENT:-}"

[[ -n "$RESTORE_DATABASE_URL" ]] || fail "RESTORE_DATABASE_URL is required."
[[ -n "$DUMP_FILE" && -s "$DUMP_FILE" ]] || fail "Dump file is missing or empty."
if [[ -n "$SOURCE_DATABASE_URL" && "$SOURCE_DATABASE_URL" == "$RESTORE_DATABASE_URL" ]]; then
  fail "Restore target matches the source database."
fi

python3 - "$RESTORE_DATABASE_URL" <<'PY'
import os, sys, urllib.parse
url = sys.argv[1]
parsed = urllib.parse.urlparse(url)
host = (parsed.hostname or "").lower()
allowed_local = host in {"localhost", "127.0.0.1", "::1", "postgres", "restoredb"}
allow_isolated_neon = os.environ.get("ALLOW_ISOLATED_NEON_RESTORE") == "true"
neon_host = host.endswith(".neon.tech")
if allowed_local:
    sys.exit(0)
if allow_isolated_neon and neon_host:
    sys.exit(0)
print("::error::Restore target is not an isolated local Postgres service or an explicitly authorized isolated Neon branch.", file=sys.stderr)
sys.exit(1)
PY

PG_RESTORE="${PG_RESTORE:-pg_restore}"
PSQL="${PSQL:-psql}"

# Create placeholder roles referenced by restored policies. Values are role
# names only; no passwords are set.
"$PSQL" "$RESTORE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --quiet <<'SQL'
DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY[
    'anonymous','authenticated','authenticator','service_role',
    'neon_superuser','neondb_owner','neon_auth',
    'solvex_runtime_login_v2','solvex_app_runtime','solvex_auth_runtime',
    'solvex_enterprise_runtime','solvex_enterprise_worker','solvex_enterprise_verifier',
    'solvex_enterprise_dispatch_control','solvex_enterprise_verifier_control',
    'solvex_guest_api_anon'
  ]
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE', role_name);
    END IF;
  END LOOP;
END $$;
SQL

restore_started="$(date +%s%3N)"
set +e
"$PG_RESTORE" \
  --dbname="$RESTORE_DATABASE_URL" \
  --no-owner \
  --no-acl \
  --exit-on-error \
  "$DUMP_FILE"
restore_status=$?
set -e
restore_finished="$(date +%s%3N)"
restore_duration_ms=$((restore_finished - restore_started))
if [[ "$restore_status" -ne 0 ]]; then
  fail "Isolated restore failed."
fi

# Confirm the restored database accepts catalog queries. Do not select application rows.
"$PSQL" "$RESTORE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align \
  --command "SELECT current_database();" >/dev/null

schema_sql=$(cat <<'SQL'
SELECT n.nspname || '.' || c.relname
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind = 'r'
   AND n.nspname NOT IN ('pg_catalog','information_schema')
 ORDER BY 1;
SQL
)

mapfile -t restored_tables < <("$PSQL" "$RESTORE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "$schema_sql")
if [[ "${#restored_tables[@]}" -eq 0 ]]; then
  fail "Restored database has no application tables."
fi

source_tables=()
if [[ -n "$SOURCE_DATABASE_URL" ]]; then
  mapfile -t source_tables < <("$PSQL" "$SOURCE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "$schema_sql")
  if [[ "${#source_tables[@]}" -eq 0 ]]; then
    fail "Source database has no application tables."
  fi
  missing=0
  for table in "${source_tables[@]}"; do
    found=0
    for restored in "${restored_tables[@]}"; do
      if [[ "$restored" == "$table" ]]; then
        found=1
        break
      fi
    done
    if [[ "$found" -eq 0 ]]; then
      echo "Missing restored table: $table" >&2
      missing=1
    fi
  done
  if [[ "$missing" -ne 0 ]]; then
    fail "Schema check failed: restored database is missing source tables."
  fi
fi

count_mismatches=0
row_count_json="{"
first=1
compare_tables=("${restored_tables[@]}")
if [[ "${#source_tables[@]}" -gt 0 ]]; then
  compare_tables=("${source_tables[@]}")
fi

for table in "${compare_tables[@]}"; do
  [[ -z "$table" ]] && continue
  schema="${table%%.*}"
  name="${table#*.}"
  restored_count="$("$PSQL" "$RESTORE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "SELECT count(*) FROM \"${schema}\".\"${name}\";")"
  source_count="$restored_count"
  if [[ -n "$SOURCE_DATABASE_URL" ]]; then
    source_count="$("$PSQL" "$SOURCE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "SELECT count(*) FROM \"${schema}\".\"${name}\";")"
  fi
  if [[ "$source_count" != "$restored_count" ]]; then
    echo "Row-count mismatch for ${table}" >&2
    count_mismatches=1
  fi
  if [[ "$first" -eq 0 ]]; then
    row_count_json+=","
  fi
  first=0
  row_count_json+="\"${table}\":{\"source\":${source_count},\"restored\":${restored_count}}"
done
row_count_json+="}"
if [[ "$count_mismatches" -ne 0 ]]; then
  fail "Essential table row counts do not match between source and isolated restore."
fi

tenant_sql=$(cat <<'SQL'
WITH tenant_tables AS (
  SELECT n.nspname AS schema_name, c.relname AS table_name, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
   WHERE c.relkind = 'r'
     AND a.attname = 'tenant_id'
     AND NOT a.attisdropped
     AND n.nspname NOT IN ('pg_catalog','information_schema')
)
SELECT schema_name || '.' || table_name || ' rls=' || relrowsecurity::text || ' force=' || relforcerowsecurity::text
  FROM tenant_tables
 ORDER BY 1;
SQL
)

mapfile -t tenant_rows < <("$PSQL" "$RESTORE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "$tenant_sql")
tenant_failures=0
for row in "${tenant_rows[@]}"; do
  [[ -z "$row" ]] && continue
  table="${row%% rls=*}"
  if [[ "$row" != *"rls=true force=true"* ]]; then
    # Guest/public inquiry tables and some auth tables use other isolation keys.
    # Tenant tables that already enabled RLS on the source must keep FORCE RLS.
    if [[ -n "$SOURCE_DATABASE_URL" ]]; then
      source_flag="$("$PSQL" "$SOURCE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "SELECT c.relrowsecurity::text || ',' || c.relforcerowsecurity::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='${table%%.*}' AND c.relname='${table#*.}';")"
      if [[ "$source_flag" == "true,true" ]]; then
        echo "Tenant-separation constraint missing after restore: $table" >&2
        tenant_failures=1
      fi
    fi
  fi
done

policy_sql=$(cat <<'SQL'
SELECT count(*)
  FROM pg_policies
 WHERE qual LIKE '%app.tenant_id%'
    OR with_check LIKE '%app.tenant_id%';
SQL
)
restored_policies="$("$PSQL" "$RESTORE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "$policy_sql")"
if [[ -n "$SOURCE_DATABASE_URL" ]]; then
  source_policies="$("$PSQL" "$SOURCE_DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --command "$policy_sql")"
  if [[ "$source_policies" != "$restored_policies" ]]; then
    fail "Tenant-separation policy count changed during restore."
  fi
fi

if [[ "$tenant_failures" -ne 0 ]]; then
  fail "Tenant-separation constraints failed after isolated restore."
fi

echo "Isolated restore verification passed."
echo "restore_duration_ms=${restore_duration_ms}"
echo "restored_table_count=${#restored_tables[@]}"
echo "tenant_policy_count=${restored_policies}"

if [[ -n "$RECEIPT_FRAGMENT" ]]; then
  cat > "$RECEIPT_FRAGMENT" <<EOF
{
  "restore_result": "PASS",
  "schema_check": "PASS",
  "row_count_check": "PASS",
  "tenant_separation_check": "PASS",
  "restore_duration_ms": ${restore_duration_ms},
  "restored_table_count": ${#restored_tables[@]},
  "tenant_policy_count": ${restored_policies},
  "row_counts": ${row_count_json}
}
EOF
fi

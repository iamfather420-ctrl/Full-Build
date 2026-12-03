#!/usr/bin/env bash
set -euo pipefail

# --attest-endpoint-only prints the parsed Neon endpoint id and exits before psql.
# It must not print the connection URL, user, or password.
attest_only=0
if [[ "${1:-}" == "--attest-endpoint-only" ]]; then
  attest_only=1
elif [[ -n "${1:-}" ]]; then
  echo "Unknown argument." >&2
  exit 2
fi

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
if [[ "$attest_only" -eq 0 && "${SOLVEX_NEON_ISOLATION_TEST_CONFIRM:-}" != "DISPOSABLE_NEON_BRANCH_ONLY" ]]; then
  echo "Refusing to apply enterprise migrations without DISPOSABLE_NEON_BRANCH_ONLY." >&2
  exit 2
fi
if [[ ! "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" =~ ^postgres(ql)?://[^/@:]+(:[^/@]*)?@([^/:?]+)(:[0-9]+)?/[^?]+ ]]; then
  echo "BLOCKED: expected a Neon PostgreSQL connection URL." >&2
  exit 2
fi
host="${BASH_REMATCH[3]}"
raw_label="${host%%.*}"
endpoint_id="${raw_label%-pooler}"
# Public Neon Auth fallback compiled into src/auth/neonAuthClient.ts.
# This branch is not a disposable migration target. Refuse it even when the
# pinned id is edited to match the pooler hostname.
public_auth_fallback_endpoint_id="ep-silent-mode-b4j1qb27"
neon_host=no
[[ "$host" == *.neon.tech ]] && neon_host=yes
pooler_label=no
[[ "$raw_label" == *-pooler ]] && pooler_label=yes
pin_match=no
[[ "$neon_host" == yes && "$endpoint_id" == "$SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID" ]] && pin_match=yes
auth_fallback=no
[[ "$endpoint_id" == "$public_auth_fallback_endpoint_id" ]] && auth_fallback=yes

print_endpoint_attestation() {
  echo "migration_host_is_neon_tech=${neon_host}"
  echo "migration_label_has_pooler_suffix=${pooler_label}"
  echo "migration_endpoint_pin=${SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID}"
  echo "migration_endpoint_matches_pin=${pin_match}"
  echo "migration_endpoint_is_public_auth_fallback=${auth_fallback}"
  if [[ "$neon_host" == yes ]]; then
    echo "migration_endpoint_id=${endpoint_id}"
  else
    echo "migration_endpoint_id=withheld_non_neon_host"
  fi
}

if [[ "$attest_only" -eq 1 ]]; then
  print_endpoint_attestation
  exit 0
fi

if [[ "$auth_fallback" == yes ]]; then
  echo "BLOCKED: migration URL endpoint is the public Neon Auth fallback branch. Enterprise migrations were not applied." >&2
  print_endpoint_attestation >&2
  exit 2
fi

# Gate on the raw hostname label. Pooler stripping is reported above but does
# not change which endpoint is allowed to receive migrations.
if [[ "$host" != *.neon.tech || "$raw_label" != "$SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID" ]]; then
  echo "BLOCKED: migration endpoint does not match the pinned disposable endpoint." >&2
  print_endpoint_attestation >&2
  exit 2
fi
command -v psql >/dev/null || { echo "psql is required." >&2; exit 2; }

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
psql "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" \
  --no-psqlrc --set=ON_ERROR_STOP=1 \
  --file=scripts/verify_enterprise_migrations.sql

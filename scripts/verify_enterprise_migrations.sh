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
if [[ ! "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" =~ ^postgres(ql)?://[^/@:]+(:[^/@]*)?@([^/:?]+)(:[0-9]+)?/[^?]+ ]]; then
  echo "BLOCKED: expected a Neon PostgreSQL connection URL." >&2
  exit 2
fi
host="${BASH_REMATCH[3]}"
raw_label="${host%%.*}"
endpoint_id="${raw_label%-pooler}"
public_auth_fallback_endpoint_id="ep-mute-block-axvy7jjd"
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

if [[ "${1:-}" == "--attest-endpoint-only" ]]; then
  print_endpoint_attestation
  exit 0
elif [[ -n "${1:-}" ]]; then
  echo "Unknown argument." >&2
  exit 2
fi

if [[ "${SOLVEX_NEON_ISOLATION_TEST_CONFIRM:-}" != "DISPOSABLE_NEON_BRANCH_ONLY" ]]; then
  echo "Refusing to apply enterprise migrations without DISPOSABLE_NEON_BRANCH_ONLY." >&2
  exit 2
fi

if [[ "$auth_fallback" == yes ]]; then
  echo "BLOCKED: migration URL endpoint is the public Neon Auth fallback branch. Enterprise migrations were not applied." >&2
  print_endpoint_attestation >&2
  exit 2
fi
if [[ "$neon_host" != yes || "$pin_match" != yes ]]; then
  echo "BLOCKED: migration endpoint does not match the pinned disposable endpoint." >&2
  print_endpoint_attestation >&2
  exit 2
fi
command -v psql >/dev/null || { echo "psql is required." >&2; exit 2; }

# Session advisory locks do not survive Neon transaction pooling. Strip the
# optional -pooler hostname label so the migration session keeps its lock for
# the whole script and concurrent CI runs cannot apply the same DDL together.
direct_url="${SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL/-pooler./.}"
if [[ "$direct_url" == "$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL" && "$host" == *-pooler.* ]]; then
  echo "BLOCKED: failed to normalize the Neon pooler hostname." >&2
  exit 2
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Shared disposable Neon CI can race on catalog rows when two validate jobs
# apply the same idempotent migrations at once. Retry only that known conflict.
attempt=1
max_attempts=5
while true; do
  log="$(mktemp)"
  if psql "$direct_url" \
    --no-psqlrc --set=ON_ERROR_STOP=1 \
    --file=scripts/verify_enterprise_migrations.sql >"$log" 2>&1; then
    cat "$log"
    rm -f "$log"
    exit 0
  fi
  cat "$log"
  if ! grep -q "tuple concurrently updated" "$log" || [[ "$attempt" -ge "$max_attempts" ]]; then
    rm -f "$log"
    exit 1
  fi
  echo "Retrying enterprise migrations after concurrent catalog update (attempt ${attempt}/${max_attempts})." >&2
  rm -f "$log"
  attempt=$((attempt + 1))
  sleep $((attempt * 2))
done

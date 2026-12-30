#!/usr/bin/env bash
# Create a custom-format dump, restore-verify it in isolation, then encrypt with age.
# Uploads are the caller's responsibility. This script never uploads artifacts
# and never prints database contents, connection strings, or private keys.
set -euo pipefail

fail() {
  echo "::error::$1" >&2
  exit 1
}

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORKDIR="${BACKUP_WORKDIR:-$ROOT/.backup-work}"
SOURCE_DATABASE_URL="${SOURCE_DATABASE_URL:-}"
RESTORE_DATABASE_URL="${RESTORE_DATABASE_URL:-}"
BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
REPOSITORY_PRIVATE="${REPOSITORY_PRIVATE:-}"
BACKUP_KIND="${BACKUP_KIND:-production}"
PG_DUMP="${PG_DUMP:-pg_dump}"

mkdir -p "$WORKDIR"
chmod 700 "$WORKDIR"

cleanup_plaintext() {
  if [[ -n "${DUMP_FILE:-}" && -f "$DUMP_FILE" ]]; then
    shred -u "$DUMP_FILE" 2>/dev/null || rm -f "$DUMP_FILE"
  fi
}
trap cleanup_plaintext EXIT

export REPOSITORY_PRIVATE BACKUP_AGE_RECIPIENT SOURCE_DATABASE_URL RESTORE_DATABASE_URL
bash "$ROOT/scripts/backup_preflight.sh" all

DATE="$(date -u +%Y-%m-%d)"
DUMP_FILE="$WORKDIR/neon-dump-${DATE}.dump"
AGE_FILE="$WORKDIR/neon-dump-${DATE}.dump.age"
RECEIPT_FILE="$WORKDIR/neon-dump-${DATE}.receipt.json"
RESTORE_FRAGMENT="$WORKDIR/restore-fragment.json"

dump_started="$(date +%s%3N)"
"$PG_DUMP" \
  --dbname="$SOURCE_DATABASE_URL" \
  --format=custom \
  --no-owner \
  --file="$DUMP_FILE"
dump_finished="$(date +%s%3N)"
dump_duration_ms=$((dump_finished - dump_started))

[[ -s "$DUMP_FILE" ]] || fail "Dump file is empty."
plaintext_sha256="$(sha256sum "$DUMP_FILE" | awk '{print $1}')"
plaintext_bytes="$(wc -c < "$DUMP_FILE" | tr -d ' ')"

export DUMP_FILE RECEIPT_FRAGMENT="$RESTORE_FRAGMENT"
bash "$ROOT/scripts/verify_isolated_restore.sh"

age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$AGE_FILE" "$DUMP_FILE"
[[ -s "$AGE_FILE" ]] || fail "Encrypted backup file is empty."
if grep -a -q "PGDMP" "$AGE_FILE"; then
  fail "Encrypted output still looks like a plaintext custom-format dump."
fi

ciphertext_sha256="$(sha256sum "$AGE_FILE" | awk '{print $1}')"
ciphertext_bytes="$(wc -c < "$AGE_FILE" | tr -d ' ')"
bash "$ROOT/scripts/verify_backup_checksums.sh" "$DUMP_FILE" "$plaintext_sha256" "$AGE_FILE" "$ciphertext_sha256"

created_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
cycle="FIXTURE_ONLY_NOT_OPERATIONAL"
if [[ "$BACKUP_KIND" == "production" ]]; then
  cycle="NOT_YET_PROVEN"
fi

python3 - "$RECEIPT_FILE" "$RESTORE_FRAGMENT" "$created_at" "$BACKUP_KIND" "$cycle" \
  "$plaintext_sha256" "$ciphertext_sha256" "$plaintext_bytes" "$ciphertext_bytes" \
  "$dump_duration_ms" "$AGE_FILE" <<'PY'
import json, os, sys
(
    receipt_file, restore_fragment, created_at, backup_kind, cycle,
    plaintext_sha256, ciphertext_sha256, plaintext_bytes, ciphertext_bytes,
    dump_duration_ms, age_file,
) = sys.argv[1:]
with open(restore_fragment, encoding="utf-8") as fh:
    restore = json.load(fh)
receipt = {
    "schema": "solvex-encrypted-backup-receipt/v1",
    "created_at": created_at,
    "backup_kind": backup_kind,
    "operational": False,
    "real_backup_restore_cycle": cycle,
    "encryption": "age",
    "recipient_source": "BACKUP_AGE_RECIPIENT",
    "plaintext_sha256": plaintext_sha256,
    "ciphertext_sha256": ciphertext_sha256,
    "plaintext_bytes": int(plaintext_bytes),
    "ciphertext_bytes": int(ciphertext_bytes),
    "dump_duration_ms": int(dump_duration_ms),
    "restore_duration_ms": restore.get("restore_duration_ms"),
    "restore_result": restore.get("restore_result"),
    "schema_check": restore.get("schema_check"),
    "row_count_check": restore.get("row_count_check"),
    "tenant_separation_check": restore.get("tenant_separation_check"),
    "restored_table_count": restore.get("restored_table_count"),
    "tenant_policy_count": restore.get("tenant_policy_count"),
    "row_counts": restore.get("row_counts"),
    "artifact_ciphertext": os.path.basename(age_file),
    "retention_days": 30,
    "repository_private": True,
    "plaintext_uploaded": False,
    "notes": "No database contents, credentials, or private keys are included. Fixture receipts never mark the backup system operational.",
}
with open(receipt_file, "w", encoding="utf-8") as fh:
    json.dump(receipt, fh, indent=2, sort_keys=True)
    fh.write("\n")
PY

echo "Encrypted backup prepared."
echo "AGE_FILE=$AGE_FILE"
echo "RECEIPT_FILE=$RECEIPT_FILE"
echo "PLAINTEXT_SHA256=$plaintext_sha256"
echo "CIPHERTEXT_SHA256=$ciphertext_sha256"
echo "DUMP_DURATION_MS=$dump_duration_ms"

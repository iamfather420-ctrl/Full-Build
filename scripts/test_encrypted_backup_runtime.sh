#!/usr/bin/env bash
# Fixture-only encrypted backup tests. These tests never mark the backup system
# operational and never use production credentials or production data.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORKDIR="$(mktemp -d)"
IDENTITY_FILE="$WORKDIR/ephemeral-age-identity.txt"
RECIPIENT=""
PGHOST="${FIXTURE_PGHOST:-127.0.0.1}"
PGPORT="${FIXTURE_PGPORT:-5432}"
PGUSER="${FIXTURE_PGUSER:-postgres}"
PGPASSWORD="${FIXTURE_PGPASSWORD:-}"
export PGPASSWORD="$PGPASSWORD"

cleanup() {
  if [[ -f "$IDENTITY_FILE" ]]; then
    shred -u "$IDENTITY_FILE" 2>/dev/null || rm -f "$IDENTITY_FILE"
  fi
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $1" >&2
  exit 1
}

psql_admin() {
  psql --no-psqlrc --set ON_ERROR_STOP=1 --host "$PGHOST" --port "$PGPORT" --username "$PGUSER" "$@"
}

echo "Preparing isolated fixture databases"
psql_admin --dbname postgres --command "SELECT 1;" >/dev/null
psql_admin --dbname postgres --command "DROP DATABASE IF EXISTS solvex_fixture_restore;"
psql_admin --dbname postgres --command "CREATE DATABASE solvex_fixture_source;" || true
psql_admin --dbname postgres --command "DROP DATABASE IF EXISTS solvex_fixture_source;"
psql_admin --dbname postgres --command "CREATE DATABASE solvex_fixture_source;"
psql_admin --dbname postgres --command "CREATE DATABASE solvex_fixture_restore;"

psql_admin --dbname solvex_fixture_source <<'SQL'
CREATE TABLE tenant_records (
  id integer PRIMARY KEY,
  tenant_id text NOT NULL,
  payload text NOT NULL
);
ALTER TABLE tenant_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_records_tenant_isolation ON tenant_records
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
INSERT INTO tenant_records (id, tenant_id, payload) VALUES
  (1, 'tenant-a', 'fixture-a'),
  (2, 'tenant-b', 'fixture-b');
SQL

SOURCE_DATABASE_URL="postgresql://${PGUSER}@${PGHOST}:${PGPORT}/solvex_fixture_source"
RESTORE_DATABASE_URL="postgresql://${PGUSER}@${PGHOST}:${PGPORT}/solvex_fixture_restore"
if [[ -n "$PGPASSWORD" ]]; then
  SOURCE_DATABASE_URL="postgresql://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/solvex_fixture_source"
  RESTORE_DATABASE_URL="postgresql://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/solvex_fixture_restore"
fi

echo "Missing recipient fails closed"
if REPOSITORY_PRIVATE=true BACKUP_AGE_RECIPIENT= SOURCE_DATABASE_URL="$SOURCE_DATABASE_URL" \
  bash "$ROOT/scripts/backup_preflight.sh" recipient; then
  fail "missing recipient should fail closed"
fi

echo "Public repository fails closed"
if REPOSITORY_PRIVATE=false bash "$ROOT/scripts/backup_preflight.sh" private; then
  fail "public repository should fail closed"
fi

echo "Checksum mismatch fails"
printf 'fixture-bytes' > "$WORKDIR/checksum-target.bin"
good_sum="$(sha256sum "$WORKDIR/checksum-target.bin" | awk '{print $1}')"
if bash "$ROOT/scripts/verify_backup_checksums.sh" "$WORKDIR/checksum-target.bin" "0000000000000000000000000000000000000000000000000000000000000000"; then
  fail "checksum mismatch should fail"
fi
bash "$ROOT/scripts/verify_backup_checksums.sh" "$WORKDIR/checksum-target.bin" "$good_sum"

echo "Failed step cannot report success"
if bash -c 'set -euo pipefail; false; echo success'; then
  fail "failed step should abort the script"
fi

echo "Generating ephemeral CI test keypair"
age-keygen -o "$IDENTITY_FILE" >/dev/null 2>&1
RECIPIENT="$(age-keygen -y "$IDENTITY_FILE")"
[[ "$RECIPIENT" == age1* ]] || fail "ephemeral recipient was not created"
if grep -q AGE-SECRET-KEY "$ROOT/scripts/encrypted_database_backup.sh"; then
  fail "backup script must not contain an age private identity"
fi

echo "Running fixture dump, isolated restore, and encryption round-trip"
export BACKUP_WORKDIR="$WORKDIR/backup"
REPOSITORY_PRIVATE=true \
BACKUP_AGE_RECIPIENT="$RECIPIENT" \
SOURCE_DATABASE_URL="$SOURCE_DATABASE_URL" \
RESTORE_DATABASE_URL="$RESTORE_DATABASE_URL" \
BACKUP_KIND=fixture \
bash "$ROOT/scripts/encrypted_database_backup.sh"

AGE_FILE="$(find "$BACKUP_WORKDIR" -name '*.dump.age' -print -quit)"
RECEIPT_FILE="$(find "$BACKUP_WORKDIR" -name '*.receipt.json' -print -quit)"
[[ -s "$AGE_FILE" && -s "$RECEIPT_FILE" ]] || fail "encrypted fixture outputs missing"
if find "$BACKUP_WORKDIR" -name '*.dump' | grep -q .; then
  fail "plaintext dump remained after fixture encryption"
fi

python3 - "$RECEIPT_FILE" <<'PY'
import json, sys
receipt = json.load(open(sys.argv[1], encoding="utf-8"))
assert receipt["operational"] is False
assert receipt["backup_kind"] == "fixture"
assert receipt["restore_result"] == "PASS"
assert receipt["plaintext_uploaded"] is False
assert "row_counts" in receipt
print("Fixture receipt recorded restore PASS without marking the system operational")
PY

DECRYPTED="$WORKDIR/roundtrip.dump"
age --decrypt --identity "$IDENTITY_FILE" --output "$DECRYPTED" "$AGE_FILE"
expected="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["plaintext_sha256"])' "$RECEIPT_FILE")"
bash "$ROOT/scripts/verify_backup_checksums.sh" "$DECRYPTED" "$expected"

echo "Discarding ephemeral CI test identity"
shred -u "$IDENTITY_FILE" 2>/dev/null || rm -f "$IDENTITY_FILE"
[[ ! -f "$IDENTITY_FILE" ]] || fail "ephemeral identity was not discarded"

echo "Encrypted backup fixture tests passed. Backup system remains NOT OPERATIONAL."

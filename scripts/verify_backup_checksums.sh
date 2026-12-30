#!/usr/bin/env bash
# Verify SHA-256 checksums for backup files. Prints digests only, never file contents.
set -euo pipefail

fail() {
  echo "::error::$1" >&2
  exit 1
}

if [[ $# -lt 2 ]]; then
  fail "Usage: verify_backup_checksums.sh <file> <expected-sha256> [file expected-sha256]..."
fi

if (( $# % 2 != 0 )); then
  fail "Checksum arguments must be file/digest pairs."
fi

while (( $# > 0 )); do
  file="$1"
  expected="$2"
  shift 2
  if [[ ! -f "$file" ]]; then
    fail "Checksum target is missing: $file"
  fi
  if [[ ! "$expected" =~ ^[a-f0-9]{64}$ ]]; then
    fail "Expected checksum is not a SHA-256 hex digest."
  fi
  actual="$(sha256sum "$file" | awk '{print $1}')"
  if [[ "$actual" != "$expected" ]]; then
    fail "Checksum mismatch for $(basename "$file")."
  fi
  echo "Checksum verified for $(basename "$file"): $actual"
done

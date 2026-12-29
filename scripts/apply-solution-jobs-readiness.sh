#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PATCH="$ROOT/src/enterprise/patches/solution-jobs-readiness.patch"
TARGET="$ROOT/src/enterprise/solution-jobs.ts"
test -f "$PATCH"
test -f "$TARGET"
if grep -q 'probeGuestRunnerExecutionReadiness' "$TARGET"; then
  echo "already applied"
  exit 0
fi
patch -p1 --directory="$ROOT" < "$PATCH"
grep -q 'probeGuestRunnerExecutionReadiness' "$TARGET"
echo "applied OK"

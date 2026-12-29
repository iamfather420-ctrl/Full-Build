#!/bin/bash
# Install SOLVEX pre-commit into this clone.
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
if [ ! -d .git ]; then
  echo "Not a git repository: $ROOT" >&2
  exit 1
fi
mkdir -p .git/hooks
cp -f scripts/git-hooks/pre-commit .git/hooks/pre-commit
chmod 755 .git/hooks/pre-commit scripts/git-hooks/pre-commit
git config --unset-all core.hooksPath 2>/dev/null || true
echo "Installed: $ROOT/.git/hooks/pre-commit"

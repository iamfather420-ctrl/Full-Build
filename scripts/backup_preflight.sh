#!/usr/bin/env bash
# Fail-closed gates for encrypted database backups.
# Never prints secret values, recipient private keys, or database contents.
set -euo pipefail

fail() {
  echo "::error::$1" >&2
  exit 1
}

require_private_repository() {
  local flag="${REPOSITORY_PRIVATE:-}"
  if [[ "$flag" != "true" ]]; then
    fail "Repository is not private. Encrypted backups upload only when github.event.repository.private == true."
  fi
}

require_age_recipient() {
  local recipient="${BACKUP_AGE_RECIPIENT:-}"
  if [[ -z "$recipient" ]]; then
    fail "BACKUP_AGE_RECIPIENT is missing. Set the repository variable to the owner's offline age public recipient."
  fi
  if [[ "$recipient" == AGE-SECRET-KEY-* ]]; then
    fail "BACKUP_AGE_RECIPIENT looks like a private identity. Store only the public recipient in the repository variable."
  fi
  if [[ ! "$recipient" =~ ^age1[0-9a-z]{20,}$ ]]; then
    fail "BACKUP_AGE_RECIPIENT is not a valid age public recipient."
  fi
}

require_source_database_url() {
  if [[ -z "${SOURCE_DATABASE_URL:-}" ]]; then
    fail "SOURCE_DATABASE_URL is unavailable. Check the job secret configuration."
  fi
}

refuse_identical_restore_target() {
  if [[ -n "${SOURCE_DATABASE_URL:-}" && -n "${RESTORE_DATABASE_URL:-}" && "$SOURCE_DATABASE_URL" == "$RESTORE_DATABASE_URL" ]]; then
    fail "Restore target matches the source database. Isolated restore must never use the production URL."
  fi
}

cmd="${1:-all}"
case "$cmd" in
  private) require_private_repository ;;
  recipient) require_age_recipient ;;
  source) require_source_database_url ;;
  restore-target) refuse_identical_restore_target ;;
  all)
    require_private_repository
    require_age_recipient
    require_source_database_url
    refuse_identical_restore_target
    ;;
  *)
    fail "Unknown preflight command: $cmd"
    ;;
esac

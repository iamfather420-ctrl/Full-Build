# SOLVEX database backup security report

**Date:** 2026-12-30  
**Repository:** `iamfather420-ctrl/Full-Build`  
**Replacement backup status:** **NOT OPERATIONAL**

Fixture or synthetic restore tests in CI are tests only. They do not make the backup system operational.

## 1. Six-copy exposure inventory and access status

Dumps were not downloaded. Metadata only:

| Id | Name | Created (UTC) | Expires (UTC) | Size (bytes) |
|---|---|---|---|---|
| 18231577448 | solvex-neon-backup-52728246076 | 2026-12-30 10:12 | 2027-01-29 10:12 | 90997 |
| 18135084332 | solvex-neon-backup-52499743518 | 2026-12-29 10:20 | 2027-01-28 10:20 | 90985 |
| 18042774342 | solvex-neon-backup-52278395863 | 2026-12-28 10:45 | 2027-01-27 10:45 | 90953 |
| 18232030255 | solvex-code-backup-52728246076 | 2026-12-30 10:12 | 2027-01-29 10:12 | 299830527 |
| 18135626524 | solvex-code-backup-52499743518 | 2026-12-29 10:20 | 2027-01-28 10:20 | 299800166 |
| 18043716105 | solvex-code-backup-52278395863 | 2026-12-28 10:45 | 2027-01-27 10:45 | 298100962 |

These artifacts stay in place until a replacement backup passes a real isolated restore. This work does not delete them. GitHub Actions artifact expiry cannot be extended. The oldest copies expire on 2027-01-27; the newest expire on 2027-01-29.

At report time the repository was still **public**. Anonymous access is closed by making the repository private, which the owner is handling in the GitHub UI.

## 2. Additional exposure locations checked

- Current `daily-backup.yml` on `main` after PR #569: scheduled job fails closed and uploads nothing.
- Workflow upload paths are covered by a static CI policy that forbids plaintext dump uploads.
- Artifact listing showed only the six known `solvex-neon-backup-*` / `solvex-code-backup-*` copies among current artifacts.
- Dump contents were not inspected.

## 3. Evidence preservation

Artifact ids, names, sizes, and expiry timestamps were recorded. Contents were not copied into git, logs, or this report.

## 4. Repository visibility

Owner action: make `Full-Build` private and confirm anonymous artifact download is denied. This agent did not change visibility.

## 5. Credential exposure assessment

See `docs/security/DB_DUMP_EXPOSURE_ASSESSMENT.md`. Types only:

- Plaintext HMAC signing secrets
- Plaintext session identifiers and session payloads
- Hashed passwords, session tokens, invite tokens, and dispatch nonces
- Wrapped AGATE node keys
- Neon Auth identity emails and possible undeclared managed auth secrets
- Plaintext personal, tenant, inquiry, problem, attachment, and ledger data

No credential values were read from dumps. No rotation was performed.

## 6. Neon PITR

**NOT INSPECTED.** Neon console access was not used. Owner must confirm PITR enablement, retention, and covered branches in the Neon console.

## 7. Encrypted backup architecture

- Manual workflow only; 4 AM schedule disabled
- Fail closed if the repository is public
- Fail closed if `BACKUP_AGE_RECIPIENT` is missing
- `pg_dump` custom format
- Isolated restore into a job-local Postgres service
- `age` encryption to the owner's public recipient
- Upload `.age` + JSON receipt only, 30-day retention
- Private identity stays offline

## 8. Encryption and integrity tests

CI covers:

- Static scan that plaintext dumps are never passed to `upload-artifact`
- Missing recipient fails closed
- Public repository fails closed
- Checksum mismatch fails
- Retention is 30 days
- A failed step cannot report success
- Fixture encrypt/decrypt round-trip with an ephemeral keypair that is discarded

These are tests, not an operational proof.

## 9. Real backup and isolated restore — NOT YET PROVEN

The following cycle has **not** run:

1. Real `pg_dump` from the production database
2. Isolated restore of that dump into a non-production database
3. Schema and row-count or tenant-constraint checks
4. `age` encryption
5. Private artifact upload
6. Download of that artifact
7. Checksum verification
8. Decrypt and restore into an isolated non-production database
9. Dated receipt with no data or credentials

Until that receipt exists, replacement backup status remains **NOT OPERATIONAL**.

## 10. Scheduled workflow

The 4 AM schedule is disabled. `daily-backup.yml` has `workflow_dispatch` only. Re-enable `cron: '0 10 * * *'` only after the real cycle passes.

A scheduled run cannot succeed today: the schedule is off, the repository is still public, and `BACKUP_AGE_RECIPIENT` is not set.

## 11. CI and PR

Recorded on the pull request after checks complete.

## 12. Remaining blockers and owner actions

1. Create an age keypair offline and set repository variable `BACKUP_AGE_RECIPIENT` to the public recipient only.
2. Make the repository private.
3. Confirm Neon PITR in the Neon console.
4. Provide an isolated restore target for the owner-side proof: the workflow uses a disposable local Postgres service; an owner-side restore may use a Neon branch, which needs Neon access.
5. Run the manual Daily Backup workflow, download the artifact, verify checksums, and restore in isolation.
6. Keep the six existing artifacts until that real cycle passes, and finish the replacement before artifact expiry.
7. Decide separately whether to rotate database-resident secrets. This work does not rotate them.

No paid services were added.

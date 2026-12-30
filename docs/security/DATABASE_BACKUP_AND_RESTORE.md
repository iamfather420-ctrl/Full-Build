# Database backup and restore

**Status:** NOT OPERATIONAL  
**Date:** 2026-12-30

The replacement encrypted backup is implemented, but it is **not operational**. CI fixture restore tests do not prove production recoverability. The system stays NOT OPERATIONAL until a real backup from the production database is encrypted, uploaded privately, downloaded, checksum-verified, and restored into an isolated non-production database, with a dated receipt that contains no data or credentials.

The 4 AM CT schedule stays **disabled** until that real cycle passes and the other Phase 6 gates are met.

## Existing Actions artifacts

The six previously created artifacts stay in place:

| Artifact id | Name | Expires (UTC) |
|---|---|---|
| 18231577448 | `solvex-neon-backup-52728246076` | 2027-01-29 |
| 18135084332 | `solvex-neon-backup-52499743518` | 2027-01-28 |
| 18042774342 | `solvex-neon-backup-52278395863` | 2027-01-27 |
| 18232030255 | `solvex-code-backup-52728246076` | 2027-01-29 |
| 18135626524 | `solvex-code-backup-52499743518` | 2027-01-28 |
| 18043716105 | `solvex-code-backup-52278395863` | 2027-01-27 |

Do not delete these artifacts until a replacement backup has passed a real isolated restore test. Public access is closed by making the repository private. GitHub Actions artifact expiry cannot be extended, so the replacement backup must be proven before the oldest copies expire.

## Architecture

1. Manual `workflow_dispatch` of `.github/workflows/daily-backup.yml` (schedule omitted on purpose).
2. Fail closed unless `github.event.repository.private == true`.
3. Fail closed unless repository variable `BACKUP_AGE_RECIPIENT` is a public `age1...` recipient.
4. `pg_dump` custom format from `NEON_DATABASE_URL`.
5. SHA-256 of the plaintext dump.
6. Restore the **plaintext** dump into the job's disposable local Postgres service. Never restore over production.
7. Check schema, table row counts, and tenant-separation constraints. Record duration.
8. Encrypt with `age` to the public recipient. The private identity stays offline with the owner.
9. SHA-256 of the `.age` file.
10. Delete the plaintext dump on the runner.
11. Upload only the `.age` file and a JSON receipt, retention 30 days.
12. Write a job summary receipt with checksums, sizes, duration, and restore result. No row contents.

Concurrency group `solvex-daily-backup` prevents overlapping runs. Any failed step fails the job.

## Owner setup

1. On an offline machine, create the age keypair. Keep the private identity offline. Do not paste it into chat, GitHub, or the repository.

```bash
age-keygen -o solvex-backup-age-identity.txt
age-keygen -y solvex-backup-age-identity.txt
```

2. In GitHub: Settings → Secrets and variables → Actions → Variables, create `BACKUP_AGE_RECIPIENT` with the **public** `age1...` value only.
3. Make `Full-Build` private.
4. Confirm Neon point-in-time recovery in the Neon console. This repository cannot read Neon PITR settings.
5. Run **Daily Backup** manually from the Actions tab.
6. Download the encrypted artifact, verify checksums, decrypt offline, and restore into an isolated target.

## Decrypt with the offline identity

```bash
sha256sum neon-dump-YYYY-MM-DD.dump.age
# Compare with ciphertext_sha256 in the receipt.

age --decrypt \
  --identity solvex-backup-age-identity.txt \
  --output neon-dump-YYYY-MM-DD.dump \
  neon-dump-YYYY-MM-DD.dump.age

sha256sum neon-dump-YYYY-MM-DD.dump
# Compare with plaintext_sha256 in the receipt.
```

## Isolated restore

Restore only into a disposable database. Never use the production `NEON_DATABASE_URL`.

Local Postgres example:

```bash
createdb solvex_restore_isolated
pg_restore \
  --dbname="postgresql://localhost/solvex_restore_isolated" \
  --no-owner \
  --no-acl \
  --exit-on-error \
  neon-dump-YYYY-MM-DD.dump
```

Neon branch example, after the owner creates an isolated branch in the Neon console:

```bash
pg_restore \
  --dbname="$ISOLATED_NEON_BRANCH_URL" \
  --no-owner \
  --no-acl \
  --exit-on-error \
  neon-dump-YYYY-MM-DD.dump
```

Then check catalog metadata and counts only:

```sql
SELECT n.nspname, c.relname
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind = 'r'
   AND n.nspname NOT IN ('pg_catalog', 'information_schema')
 ORDER BY 1, 2;

SELECT count(*) FROM solvex_enterprise.problem_submissions;
SELECT count(*) FROM pg_policies WHERE qual LIKE '%app.tenant_id%';
```

Do not select customer rows, session payloads, emails, or secret columns into logs or tickets.

Record a dated receipt with: date, artifact name, ciphertext SHA-256, plaintext SHA-256, restore target class (`local-postgres` or `isolated-neon-branch`), restore result, schema check, row-count check, tenant-separation check, and duration. Do not include data or credentials.

## Re-enabling the 4 AM schedule

Only after the real cycle receipt exists:

1. Add `schedule: cron: '0 10 * * *'` (10:00 UTC = 4:00 AM CT during standard time).
2. Keep the private-repo, recipient, encryption, checksum, isolated restore, and retention gates.
3. Leave existing plaintext artifacts in place until the owner confirms the replacement is recoverable.

## What CI proves

CI proves fail-closed gates, checksum mismatch detection, retention, upload-path policy, and a fixture dump/restore/encrypt round-trip with an ephemeral keypair that is discarded. CI does **not** make the backup system operational.

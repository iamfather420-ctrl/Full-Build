# Stage 22 Phase 3 — E2E wiring PR notes

## Root cause (confirmed on main 734d4245)

`buildStage22ProductForCompletedJob` (src/enterprise/worker.ts) had **zero
call sites**. Stage 22 was implemented and unit-tested in Phase 2 but never
invoked by any completion path, so no `stage22_products` row could ever be
created in production. `productId` was also absent from job/evidence
readback.

## What this change does

1. **Readback fields** — enterprise job (`GET /solution-jobs/:jobId`,
   problem job readback) and evidence (`customer-evidence`, `/evidence`)
   responses now carry `productId`, `productUrl` (`/products/:productId`),
   `productStatus`, `productAvailability`, `artifactSha256`,
   `releaseAuthorization` from a tenant-scoped `stage22_products` lookup.
   Absent/unavailable product => all fields `null` (fail-closed).
2. **Completion wiring** — `ensureStage22ForCompletedJob` is invoked:
   - in the worker completion path (`dispatchEnterpriseSolutionJob`) for
     every terminal job, including the Kinetic-blocked early return, under
     the already verified+consumed signed dispatch (tenant/job/source
     re-checked against persisted state);
   - again idempotently in the runtime completion path
     (`dispatchEnterpriseSolutionJobRemote`) after source/JIT/software
     artifact persistence, under the re-verified completed dispatch.
   Eligible jobs (REVIEW_REQUIRED, 21/21 PASSED, Stage 6 sandbox receipt,
   Stage 14 attestation ID) build + runtime-test + independently verify +
   store + read back + record PASSED. Ineligible jobs record Stage 22
   **BLOCKED** with exact blockers. Idempotent per
   `(tenant_id, solution_job_id, source_sha256)` (unique index, migration
   0043): retries return/upgrade the same row, never duplicate. There is
   no lease/heartbeat mechanism for enterprise solution jobs (only the
   MMTI track queue has one), so none is claimed; the signed one-time
   dispatch + unique index are the concurrency guard.
   Gate evidence passed to `runStage22` is the two real evidence gates
   (STAGE6_SANDBOX_RECEIPT, STAGE14_INDEPENDENT_ATTESTATION). The 46-gate
   catalog is not evaluated per enterprise job, so no GATE-01..46 PASSED
   claims are fabricated.
3. **Migration 0043 + ledger SHA backfill** — relaxes product checks for
   BLOCKED records (`undetermined` / `NOT_AVAILABLE`), adds the
   idempotency unique index and completion-path grants (runtime UPDATE;
   worker SELECT/INSERT/UPDATE under tenant RLS), seeds ledger rows.
   `scripts/backfill_migration_ledger_sha.ts` populates ledger SHA-256 for
   0041/0042/0043 from repo files, fail-closed on mismatch, using
   `SOLVEX_MIGRATION_DATABASE_URL` (migration owner credential; ledger is
   default-deny for runtime/worker). Supports `--dry-run`, verifies by
   readback.
4. **Artifact readback verification endpoint** —
   `GET /api/enterprise/products/:productId/verify-artifact` (authenticated,
   tenant-scoped): reads the real stored bundle bytes, compares SHA-256 to
   the DB `bundle_sha256` and the in-bundle manifest `artifactSha256` to
   the DB `artifact_sha256`. Reports `MATCH` / `MISMATCH` / `BLOCKED`
   distinctly. Cross-tenant products return 404, indistinguishable from
   absent.

## What a production job needs vs current state

| Prerequisite | Needed | Current prod state (2027-01-01) |
|---|---|---|
| Job status | REVIEW_REQUIRED, 21/21 PASSED | Legacy jobs reached it under pre-Phase-2 Stage 6/14 rules |
| Stage 6 | Real sandbox receipt: `sandbox_started=true`, digest-pinned `sandbox_image_digest` | Receipts PASSED with `sandbox_started=false`; no `SOLVEX_SANDBOX_IMAGE` on any service; 0042 corrections supersede the claim |
| Stage 14 | `independent_attestation_id` bound to source digest | First-party evidence only; no attestation rows |
| Artifact store | S3 PUT/GET round-trip from runtime (and worker if it builds) | Metadata/object match observed; content round-trip not yet proven live |
| DB | Migrations 0041/0042 applied (done), **0043 applied before deploying this code** | 0043 not applied; ledger SHA-256 NULL until backfill script runs |

Consequence: existing production jobs will record Stage 22 BLOCKED with
`STAGE6_SANDBOX_RECEIPT_MISSING; STAGE14_INDEPENDENT_ATTESTATION_MISSING`.
That is the honest state, not a regression. A product row with PASSED
requires a new job run with a real sandbox image and an independent
attestation, or a separately authorized re-run path supplying both.

## Deploy order (owner-authorized steps, not done by this PR)

1. Apply migration 0043 to production Neon.
2. Run `scripts/backfill_migration_ledger_sha.ts` with the migration
   credential (dry-run first).
3. Merge + deploy Full-Build services that run the worker/runtime paths
   (kinetic-120-clone auto-deploys from main; enterprise-worker service is
   on a drifted branch per Phase 2 reconciliation — reconcile before
   expecting worker-side recording; runtime-side wiring covers
   REVIEW_REQUIRED jobs regardless).
4. Verify: complete a job, read back product fields, call
   `verify-artifact`, expect BLOCKED (current evidence) — not PASSED —
   until sandbox + attestation exist.

No deploy/publish/spend/sign, no Render/Neon changes, and no live
migration application are performed by this change.

# SolveX B2B enterprise readiness — evidence register

**As of:** 2026-11-29  
**Repository baseline:** `iamfather420-ctrl/Full-Build@cbfa17ab8f0fdf4cb5e4408807cebd220de374f6`  
**Disposition:** **NOT READY FOR PRODUCTION OR BDC OPERATIONAL REPRESENTATION**

This register separates source-code presence, CI verification, live-environment evidence, and operational authorization. A passing build is not a production deployment, and a configured control is not proof that the control works in the target environment.

## Executive architecture

```text
Enterprise customer / organization
  -> OIDC identity + verified active tenant membership
  -> tenant-scoped problem intake
  -> explicit OWNER / ADMIN problem review
  -> tenant-scoped solution job queue
  -> separately authenticated worker (NOT CONNECTED)
  -> tenant-isolated execution and independent verification
  -> persisted per-stage evidence
  -> separate human review for customer review
  -> tenant-scoped customer evidence delivery
```

Marketplace publication, purchases, deployment, payments, and customer execution are separate authorities. A problem review or solution review must not grant any of those authorities.

## Evidence status

| Area | Current evidence | Status | Required closure |
|---|---|---|---|
| Enterprise intake | Enterprise HTTP and persistence source; tenant-scoped problem submissions | Implemented in source; live operation requires environment verification | Verify configured production identity provider, database credential, and tenant lifecycle |
| Identity and tenant claims | OIDC/session and active tenant membership middleware in shared API router | Source implemented; production IdP configuration not independently evidenced here | Verify issuer, audience, signing-key rotation, membership revocation, and session invalidation in target environment |
| Intake tenant isolation | Live Neon audit previously confirmed forced RLS and a non-bypass runtime role for `problem_submissions` | Partially verified | Repeat against the current target and retain query-level evidence |
| Review/job/evidence persistence | Additive migration `packages/db/migrations/0006_enterprise_solution_jobs.sql` exists in source | Migration NOT CONFIRMED APPLIED | Reconcile migration history, verify backup/recovery, apply only through approved migration process, then verify all four tables, forced RLS, policies, and least-privilege grants |
| Human review and job queue | Tenant-scoped review, queue, stage-record, and final-review methods exist in `src/enterprise/solution-jobs.ts` | Implemented in source; depends on migration and runtime credentials | Run restart/readback and two-tenant isolation tests against the actual runtime role |
| Worker identity and dispatch | Ed25519 signed-dispatch verifier, immutable worker-image allowlist, pinned sandbox-policy digest, short-lived claims, private verified-dispatch brand, and tenant-scoped one-time nonce store adapter are implemented in source. Migration 0007 adds the replay table and optional worker-role grants. No signing issuer, configured key, worker runtime, or public worker route exists. | **Partial / NOT CONNECTED** | Provision and audit the dispatch issuer and key rotation; create the dedicated least-privilege worker role and credential; apply migration 0007 after migration 0006; configure exact worker image and sandbox-policy digests; implement dispatch, revocation, lease, and worker runtime; prove crash recovery and replay rejection against disposable Neon |
| Execution isolation | Enterprise job receipts now require a cryptographically verified dispatch, must match its tenant/job/worker/source digest, and are accepted strictly in stage order. A failed or blocked stage immediately terminalizes the job. Enterprise stage 21 is explicitly an evidence-package seal and not marketplace publication. The legacy `src/solutions/SolutionPipeline.ts` remains unsuitable for enterprise execution. | **Blocking** | Build a separate enterprise-only runner with explicit tenant-scoped repositories and a digest-pinned sandbox; do not invoke the legacy singleton pipeline; prove network, filesystem, process, resource, and cross-tenant restrictions |
| Stage evidence and verification | Stage receipt schema and source-hash-bound persistence exist | Partial | Bind each receipt to a real worker execution, immutable source digest, stage order, independent verifier result, and signed evidence chain |
| Customer evidence delivery | A customer-safe evidence projection endpoint returns BLOCKED until a persisted source artifact, independent VERIFIED attestation, 21 passed stage receipts, and separate human acceptance exist. A new control-plane-only storeEnterpriseJobArtifact path verifies worker-submitted artifact bytes against the signed worker dispatch, uploads through the private S3 adapter, and persists metadata under the same tenant/job/worker/source binding. Database and object-store credentials remain server-side and must never be mounted in the worker sandbox. | **Blocking** | Provision approved private storage, execute a live PUT/GET digest check, implement a separately hosted verifier that independently fetches and rechecks the exact bytes, then add retention/deletion, export, audit history, and a separately authorized customer artifact download path |
| Runtime hosting | Existing Full-Build Vercel project has a READY production deployment for main commit cbfa17a and a READY PR preview; neither is a dedicated worker, hardened executor, or independent verifier runtime. Render has no dedicated enterprise service. | **Blocking** | Provide a dedicated enterprise worker/verifier runtime within the authorized resource budget; do not reuse Daisy staging or Discover Engine |
| Backup and recovery | Backup workflow exists in repository | Not proven operational | Perform and retain a successful restore drill, RPO/RTO measurements, and rollback test |
| Monitoring and operations | Operational controls and support evidence incomplete | **Blocking** | Add health/readiness separation, logs/metrics/alerts, incident response, on-call ownership, rate limits, abuse controls, and runbooks |
| Commercial controls | Payments remain disabled; marketplace is outside the enterprise execution path | Intentionally restricted | Keep disabled until separate commercial authorization and control evidence exist |
| BDC evidence pack | This register plus architecture and rollout documentation | In progress | Add verified security, continuity, support, SLA, onboarding, and financial/business materials; do not claim certification or readiness without evidence |

## Hosting verification — current no-cost audit (2026-11-29)

- Vercel team SolveX B2B Solutions is on the Hobby plan. Existing project full-build is linked to this repository.
- Existing production deployment dpl_D1T17WcC9GzXFFMwbYLvjpjAq9Cu is READY for main commit cbfa17ab8f0fdf4cb5e4408807cebd220de374f6 and serves full-build-lake.vercel.app and full-build-solvex-b2b-solutions.vercel.app. This is the existing Full-Build web application, not proof of a dedicated enterprise worker, hardened microVM executor, or independent verifier.
- PR preview deployment dpl_3F5771g4NUTCARyrQHHGmc2B8b3k is READY for commit 499e242df8c821e8e78e0331d3580a74068a0b3b. Newer preview dpl_5hKUwUJVeVJyxvHfSZkU9uFHZ1ey for commit eaf3c22815051aaaadcdc8a9196652483c85cc9f is still BUILDING. Preview target is null; no production promotion occurred.
- Earlier manual deployment attempts hit the Hobby api-deployments-free-per-day quota. No manual retry, plan upgrade, new project, or production promotion was performed.
- Render workspace inventory contains only daisy-haminja-staging and discover-engine. Both are excluded and must not be repurposed. No dedicated enterprise API, worker, or verifier service exists.
- Neon project plain-lake-48931656 default/production branch br-noisy-surf-axrdle48 is ready, but its object-storage bucket inventory is empty. No bucket or credentials were created.
- Production migrations 0006–0008 remain unapplied. Disposable Neon CI migration/RLS checks are not production migration evidence.
- GitHub main branch protection remains disabled; the available connector can inspect but cannot configure repository rulesets/branch protection.
- No paid resource, plan upgrade, production migration, secret, or production promotion was made.
- This current inventory supersedes older hosting notes elsewhere in the register.
## Tenant isolation trust boundary

The current RLS policies use `current_setting('app.tenant_id', true)`. This is safe only when the trusted server/control-plane code derives that value from a verified identity or signed worker dispatch and does not expose arbitrary SQL execution. A database principal capable of arbitrary SQL can set a custom GUC itself; therefore these policies alone are **not** a defense against compromised database credentials or arbitrary SQL execution.

- Never put a database credential in the worker sandbox or customer process.
- Keep the worker-control database credential only in the trusted enterprise API/control plane.
- Do not describe the current GUC-based policy as cryptographic isolation from a compromised DB principal.
- Before production, choose and test a stronger DB trust boundary (for example, tenant-scoped DB principals or a database-verified signed tenant context) and prove it against an adversarial cross-tenant test.

## CI evidence — what it proves and does not prove

The main-branch Build and Enterprise CI run:

- Run: [46263607784](https://github.com/iamfather420-ctrl/Full-Build/actions/runs/46263607784)
- Commit: `cbfa17ab8f0fdf4cb5e4408807cebd220de374f6`
- Result: **completed / success**
- Included successful steps for build, TypeScript, enterprise solution-job boundary tests, disposable Neon tenant isolation, signed OIDC tenant-claim lifecycle/RLS integration, proof closure, and the separate 45-gate and GATE-46 evaluation.
- Two informational secret-context reporting steps were skipped because their conditions were not applicable; they were not failures.

This run proves the checked-in workflow completed successfully in its CI environment. It does not prove that a dedicated enterprise service is deployed, that migration 0006 is applied to the production database, that a production worker exists, or that backup restoration and operational SLAs have been demonstrated.

## Required implementation sequence

### 1. Persistence closure
1. Identify the authoritative migration ledger and target database branch.
2. Capture a recoverable backup and verify restore procedure before schema change.
3. Review migration 0006 against the live schema and runtime grants.
4. Apply only through an approved migration workflow.
5. Verify forced RLS, tenant policies, foreign keys, unique constraints, and least-privilege grants for reviews, jobs, final reviews, and stage evidence.
6. Run two-tenant read/write isolation and restart/readback tests using the actual runtime role.

**Gate:** no worker dispatch until all six steps have evidence.

### 2. Worker identity and dispatch
Implemented in this PR: a source-level Ed25519 verifier, strict claim allowlist, short token lifetime, worker-image digest allowlist, pinned sandbox-policy digest, and replay-store interface backed by a tenant-scoped Neon adapter. Migration 0007 adds the nonce table and grants only when a dedicated worker role already exists. These components are not wired to a dispatch issuer or deployed worker.

1. Provision and audit a dedicated signing issuer and key rotation; no signing key is committed to the repository.
2. Create a dedicated non-superuser, non-BYPASSRLS control-plane database role for worker state; never give this credential to the worker sandbox. The migration deliberately does not create roles.
3. Apply migration 0007 only after migration 0006 and the approved backup/restore process.
4. Configure the exact immutable worker image digest and sandbox-policy digest in the verifier.
5. Verify issuer, audience, subject, expiry, tenant, job, worker, source digest, sandbox-policy digest, and execution-profile claims.
6. Reject missing, expired, replayed, wrong-tenant, wrong-job, unapproved-image, or revoked credentials.
7. Ensure public customer routes cannot start workers or submit worker receipts.
8. Prove crash recovery, retry idempotency, cancellation, and worker revocation.

**Gate:** no execution until the issuer, worker role, migrations, pinned sandbox, replay store, and dispatch are independently tested.

### 3. Tenant-safe solution execution
1. Do not call the legacy pipeline directly.
2. Replace global/singleton persistence with explicit tenant-scoped repository interfaces.
3. Separate pure solution generation from proof persistence, marketplace, billing, publication, and deployment.
4. Persist the actual generated solution artifact in an approved tenant-isolated store and bind its immutable digest to the job before dispatch; this storage integration is not implemented yet.
5. Make each stage produce a real receipt bound to the job, tenant, worker, source digest, and stage definition.
6. Stop immediately on failed or blocked stages; never synthesize missing receipts.
7. Prove isolation with adversarial two-tenant tests and a digest-pinned sandbox.

**Gate:** no result may enter review unless every required stage has a valid receipt and independent verification.

### 4. Verification and customer evidence
Implemented in this PR: separate verifier Ed25519 token validation with verifier/worker identity separation, pinned verifier image allowlist, nonce replay protection, a verification persistence schema, and a customer-safe evidence endpoint that fails closed until all gates pass. The verifier input builder refuses to proceed without 21 ordered passed receipts and a persisted artifact whose digest matches the job. It currently has no artifact-store adapter or deployed verifier, so it cannot produce a production verification result.

1. Run independent verification over the exact persisted source artifact and evidence digest.
2. Store verifier identity, verifier version/image digest, verdict, and signed evidence.
3. Produce a customer-safe evidence projection; do not expose raw source, credentials, internal reasoning, or other tenants' records.
4. Provide customer audit history, export, retention, deletion, and revocation controls.
5. Keep human acceptance separate from publication, purchase, deployment, and execution authority.

**Gate:** no customer delivery as a verified result without independent proof and an explicit human decision.

### 5. Dedicated runtime and operational controls
1. Select a dedicated enterprise API and worker runtime.
2. Use separate least-privilege credentials for API, worker, migration, and monitoring functions.
3. Configure production OIDC, secrets, custom domain, TLS, rate limits, and tenant-aware telemetry.
4. Add alerts, incident response, service ownership, backup/restore drills, and rollback proof.
5. Deploy only after code review, required CI, and explicit deployment approval.

**Gate:** no production claim until live smoke tests and recovery evidence pass.

### 6. BDC-facing readiness
Prepare an evidence-backed pack containing:
- system architecture and trust boundaries;
- tenant isolation and access-control test evidence;
- data-flow, retention, deletion, and privacy controls;
- threat model and incident response;
- backup, restore, disaster recovery, and rollback evidence;
- service ownership, support process, and measured service levels;
- customer onboarding and offboarding;
- capability limitations and explicit exclusions;
- business model, costs, and funding/use-of-funds material.

Do not represent the platform as certified, compliant, production-ready, or already serving enterprise customers unless those claims have separate, current evidence.

## Release invariants

- Capability is not authority; authority is not authorization; authorization is not execution.
- No worker starts without independently verified identity and tenant/job binding.
- No cross-tenant reads or writes are accepted.
- No incomplete or failed stage sequence can be accepted as a verified solution.
- No marketplace publication, payment, purchase, deployment, or customer execution follows implicitly from problem approval or solution review.
- Missing evidence means BLOCKED, not PASS.
- No production migration or deployment is implied by a code merge or passing CI.

## PR implementation added on 2026-11-29

- `src/enterprise/worker-boundary.ts`: Ed25519 dispatch verification, strict claims, 5-minute maximum lifetime, worker-image allowlist, sandbox-policy digest pin, replay-store contract, and separate worker database credential adapter.
- `src/enterprise/worker-boundary.test.ts`: signature tampering, key/audience/subject rejection, expiration, replay, image allowlist, sandbox-policy pin, and private verification-brand tests.
- `src/enterprise/verifier-boundary.ts` and tests: separate verifier identity, signed evidence digest, verifier image allowlist, expiry, and replay protection.
- `packages/db/migrations/0008_enterprise_independent_verifier.sql`: artifact metadata, independent verification records, and verifier replay nonce tables with forced tenant RLS. Not applied.
- Customer evidence API now exposes only a redacted stage projection after artifact persistence, independent VERIFIED attestation, and human acceptance; it is blocked otherwise.
- `packages/db/migrations/0007_enterprise_worker_dispatch_nonces.sql`: tenant-scoped nonce table with forced RLS and conditional least-privilege worker grants. Not applied.
- `src/enterprise/solution-jobs.ts`: worker transitions now accept only a branded verified dispatch; receipts must match the signed tenant/job/worker/source and advance in order; FAILED/BLOCKED immediately stops the job; enterprise stage 21 no longer seals a marketplace offer.
- CI now includes the worker-boundary regression suite.

These changes establish a tested source-level authorization boundary, not a running worker or completed sandbox. The existing stage-evidence schema still requires live migration and DB-role verification before use.

## Current decision

**Continue implementation; do not activate production.** The current main branch has a successful CI run, but worker dispatch, safe tenant-scoped execution, complete customer evidence delivery, dedicated hosting, and operational recovery/support evidence remain open.

## Hosting evidence correction — 2026-11-29, after PR #221

This addendum supersedes the earlier statement above that no Vercel project was linked to Full-Build:

- GitHub's Vercel integration reported a project named `full-build` under the `solvex-b2b-solutions` team for PR #221.
- A PR preview deployment was reported **READY** at `https://full-build-git-enterprise-bdc-readi-3c3b1f-solvex-b2b-solutions.vercel.app` (deployment record `6CsTE9F7Vq7H2nCjrQZW1MYoeyq1`). This is preview evidence only; it is not a production-domain, production-secret, or protected-runtime verification.
- Subsequent Vercel deployment attempts were rejected by the Hobby team's daily deployment limit (`api-deployments-free-per-day`, more than 100 deployments). Do not retry deployment until the limit resets; do not upgrade the plan as an implied action.
- Direct team-scoped Vercel inspection was not authorized during this audit, so project settings, domains, protection, environment variables, and production target remain unverified.
- A fresh Render workspace inventory found only `daisy-haminja-staging` and `discover-engine`. There is still no dedicated enterprise API or worker service. Neither existing service is approved for reuse by this enterprise workstream.
- No new paid resource was created, no production deployment was performed, and no secret or live database setting was changed.

**Current hosting disposition:** a Full-Build Vercel project and a READY preview are evidenced by the PR integration comment, but a protected production runtime is not established. Render has no dedicated enterprise runtime. Keep production execution BLOCKED.


## Follow-on implementation evidence — 2026-11-29

### Artifact storage adapter — source implemented, storage not provisioned
- Added `src/enterprise/artifact-store.ts`: S3-compatible SigV4 PUT/GET adapter using HTTPS only, private object requests (no public ACL), tenant-hashed object-key namespaces, UUID job paths, a 20 MiB hard size limit, strict content-type allowlist, and SHA-256 verification on retrieval.
- Added `src/enterprise/artifact-store.test.ts` and CI step `test:enterprise-artifact-store` for missing-configuration fail-closed behavior, upload/download integrity, tenant namespace isolation, and digest mismatch rejection.
- The existing Neon branch `br-noisy-surf-axrdle48` reports object storage enabled, but its bucket listing is empty. No bucket, credential, or object was created. Bucket provisioning and credentials may incur usage/cost and require an explicit resource decision.
- Required runtime variables (names only): `SOLVEX_ENTERPRISE_ARTIFACT_S3_ENDPOINT`, `SOLVEX_ENTERPRISE_ARTIFACT_S3_BUCKET`, `SOLVEX_ENTERPRISE_ARTIFACT_S3_REGION`, `SOLVEX_ENTERPRISE_ARTIFACT_S3_ACCESS_KEY_ID`, `SOLVEX_ENTERPRISE_ARTIFACT_S3_SECRET_ACCESS_KEY`, and `SOLVEX_ENTERPRISE_ARTIFACT_STORAGE_PROFILE`. Secret values must be supplied through the approved secret manager, never Git.

### Six-workstream closure status after this commit
| Workstream | Source implementation | Live/operational evidence | Disposition |
|---|---|---|---|
| 1. Persistence and tenant isolation | Migrations 0006–0008, forced-RLS checks, least-privilege grants, and disposable-branch CI integration | Live production migration, backup-before-migration, runtime-role adversarial tests, and restore evidence not supplied | **PARTIAL — production blocked** |
| 2. Worker identity and dispatch | Ed25519 dispatch verifier, replay nonce adapter, signed claim binding | No issuer/key deployment, worker service identity, lease/dispatch service, or revocation drill | **PARTIAL — not connected** |
| 3. Tenant-isolated execution | Signed dispatch is required for stage transitions; artifact store adapter now exists | No provisioned hardened microVM/isolation service or independent network/filesystem/resource-limit proof; legacy pipeline remains prohibited | **BLOCKED** |
| 4. Independent verification and evidence | Separate verifier attestation trust module, migration 0008, evidence-bundle digest binding, customer evidence withholding | No independently hosted verifier process, separate credentials/keys, actual artifact verification run, or signed live attestation | **PARTIAL — not connected** |
| 5. Hosting and operations | Vercel preview build for PR source; source-level checks | Preview is not production; no dedicated enterprise API/worker/verifier deployment, production secrets, monitoring, TLS/domain smoke test, restore drill, or incident exercise | **BLOCKED** |
| 6. BDC readiness package | Architecture/evidence register and explicit trust-boundary limitations | No independently evidenced SLA, support/on-call coverage, measured RPO/RTO, restore result, security assessment, or approved cost/use-of-funds schedule | **PARTIAL — not representable as operationally ready** |

### Explicit release decision
The new adapter is source code, not proof of a configured object store. The worker-dispatch verifier is not a worker. The verifier-attestation parser is not an independent verifier service. The Vercel preview is not production hosting. No production migration, bucket, credential, paid resource, or service was provisioned by this follow-on change.

**Release remains BLOCKED** until a hardened executor and separate verifier are deployed with distinct identities; artifact storage is provisioned and tested; migrations are applied through an approved backup/restore workflow; and live operational drills produce immutable evidence. Never convert missing provider access, keys, or infrastructure into a passing gate.

- Added `docs/enterprise/OPERATIONS_AND_RECOVERY_RUNBOOK.md`: fail-closed incident containment, dispatch pause, key revocation, isolated DB restore drill, object integrity reconciliation, worker/verifier recovery, alert requirements, severity handling, and a mandatory drill evidence record. It is an unexecuted procedure; no RPO/RTO or operational claim is made.


## Six-workstream execution update — 2026-11-29

The zero-cost implementation snapshot is maintained in docs/enterprise/NO_COST_EXECUTION_STATUS_2026-11-29.md. The latest enterprise source implementation commit is fc4ec18e5ef37b6ead8a37aa8b7ca687dfa74d70. Build and Enterprise CI run 46354414102 is in progress on this source commit. Earlier run 46311935831 passed on the prior documentation head 37c16a208693edfe74dce62f4944f54378573b18.

1. Persistence and tenant isolation: source migrations and disposable CI tests exist; production migration and adversarial production-role evidence are absent.
2. Worker identity and dispatch: signed dispatch and replay controls are implemented in source; no deployed issuer, signing key, or worker agent exists.
3. Tenant-isolated execution: job/stage transitions are bound to a verified dispatch; no hardened microVM executor or isolation proof exists.
4. Independent verifier and evidence: verifier attestation trust and artifact metadata binding exist in source; no separate verifier process, live artifact bucket, or live attestation exists.
5. Hosting and operations: preview-only Vercel deployment; no dedicated enterprise API/worker/verifier, production secrets, alerting, or completed recovery drill.
6. BDC readiness package: architecture and runbook exist; measured RPO/RTO, security assessment, support/SLA ownership, and operational sign-off remain absent.

**Disposition remains BLOCKED for production and BDC operational representation.** A successful CI run proves source behavior under its test conditions only. It does not authorize deployment, customer execution, evidence release, marketplace publication, or payments.

## Current evidence addendum — 2026-12-01 (read-only follow-up)

This addendum supersedes earlier statements in this register where later live evidence below differs. Inspection was read-only; no production deployment, migration, database write, service configuration change, credential change, or paid-resource action was performed.

### Repository and CI

- Current main: `aa2e967efff9fa2529c0793d138dbab9a92b57a4`, merge commit for PR #231 (merged 2026-12-01 15:27:40 UTC).
- PR #231 had six successful PR checks before merge. Its serverless boot regression verifies that the enterprise app can boot without optional shared DB credentials and that session-store failure returns 503 rather than bypassing authentication.
- Post-merge main checks at the time of this addendum: Authoritative 120-Case Verification and Daisy Creative Integrity passed; Build and Enterprise CI validation was still running. Do not mark the post-merge CI set fully complete until that validation finishes.
- The current main Vercel deployment `dpl_6yruMqjZhQyiYZr3cng4qmurV3wD` is READY with target `production` for this commit. This was observed after the PR merge; this inspection did not initiate the merge or deployment.
- PR #228 remains a draft, non-mergeable branch with 29 commits ahead and 3 behind current main. It contains source-level worker-executor/verifier work and branch-only infrastructure/incident documents. Do not merge it wholesale or treat those branch-only documents as mainline evidence.

### Vercel application deployment

- Existing production deployment `dpl_6yruMqjZhQyiYZr3cng4qmurV3wD` serves the existing Full-Build application aliases. It is application hosting only; it does not establish a dedicated enterprise worker or independent verifier.
- The prior PR #231 preview deployment `dpl_9AcYAYe9x4yDPwQwHGyhoGSuYt2w` was READY with no production target for PR head `e28920fcbc8513d3999ce5df422d2e6b8d8bab87`.
- These deployment records were observed, not created or promoted by this inspection.

### Neon enterprise schema and restore evidence

- Project `plain-lake-48931656`, production branch `br-noisy-surf-axrdle48`, is READY but not protected. Read-only catalog inspection found nine `solvex_enterprise` tables; all nine have row-level security enabled and FORCE RLS enabled.
- `solvex_enterprise_runtime` is LOGIN, NOSUPERUSER, and NOBYPASSRLS. However, it currently has table-level DELETE and UPDATE privileges on eight enterprise tables (problem reviews, solution-job artifacts, reviews, stage evidence, verifications, jobs, verifier nonces, and worker nonces). This does not match migration 0009's intended least-privilege state, which revokes table-wide privileges and grants only allowlisted column updates. The production runtime grant boundary therefore remains BLOCKED pending a separately authorized migration/reconciliation and role test.
- `solvex_enterprise_worker_access` and `solvex_enterprise_verifier_access` exist as NOLOGIN, NOSUPERUSER, NOBYPASSRLS roles with limited table grants. Their existence does not prove separate service identities, credential custody, or running worker/verifier services.
- No standard Drizzle/public schema-migration ledger table was found by the read-only catalog query; table presence and grants are not a substitute for a complete migration-history record.
- Restore branch `br-bold-breeze-axhcuqsw` (`solvex-enterprise-restore-drill-20261130`) reports `restore_status=restored`, `restored_from=snap-flat-credit-axtok11t`, and `restored_as=br-noisy-surf-axrdle48`. Its parent timestamp is `2026-11-30T13:36:24Z`; the restored branch was created at `2026-11-30T15:24:24Z` and is READY. It contains the same nine enterprise tables with FORCE RLS, but its role/grant state is older: the worker/verifier access roles are absent and the runtime role has only SELECT/INSERT table grants. This is evidence of a database snapshot restore, not proof of current-schema recovery or application recovery.
- RPO/RTO, restore-to-service time, application smoke tests, and post-restore tenant isolation were not measured. The snapshot object itself was not independently retrievable through the connected inspection action. Do not claim a completed disaster-recovery drill from branch metadata alone.
- The production Neon project currently reports an empty IP allowlist and public connections not blocked; both production and restore branches are unprotected. No network or branch settings were changed.

### Render runtime inventory

- The existing workspace contains exactly two services: `daisy-haminja-staging` (`srv-dc45j5ff3r2c73ac10i0`) and `discover-engine` (`srv-dc2upel6e07s73887pqg`). Both are free-plan public web services with `0.0.0.0/0` IP allowlists.
- Daisy staging tracks Full-Build main with auto-deploy disabled. Discover Engine tracks its separate deployment branch with auto-deploy enabled.
- No dedicated enterprise worker, independent verifier, GPU worker, Render Postgres, Key Value, or Workflow resource was returned. Neither existing public service is approved for repurposing.
- No Render configuration or deployment was changed.

### Sovereign inference boundary

Current main still contains external AI-provider paths: Gemini in `Solvex-core/server_native.ts`, OpenAI fallback in `artifacts/api-server/src/lib/outreach.ts`, a remote OpenAI Stage 14 evaluator in `artifacts/api-server/src/outreach-index.ts`, and an external evaluator/signer gateway in `src/security/IndependentModelOracle.ts`. `@google/genai` and provider-key examples remain in the root package/environment configuration. PR #209 contains related first-party-only work but is based on an older main and is not a safe merge candidate. The strict first-party-only requirement remains INCOMPLETE; port only reviewed changes onto current main and keep all unavailable local inference paths BLOCKED.

### Governance and remaining disposition

- GitHub main reports `protected=false`. The connected integration could not read the branch-protection endpoint (403), so owner-side configuration is required.
- Main CI success, a READY application deployment, database table presence, a restored branch, and source-level worker/verifier code are separate evidence categories. None establishes a deployed hardened worker/verifier pair, independent artifact verification, measured recovery objectives, or production execution authorization.
- Keep production dispatch, customer artifact delivery, payments, Daisy activation/training, and any production migration blocked until their separate evidence and approvals exist.

## Follow-up update — 2026-12-01 15:43 UTC

- PR #231 was merged as `aa2e967efff9fa2529c0793d138dbab9a92b57a4`. Post-merge `verify`, `creative-integrity`, and `validate` checks have now all completed successfully.
- Vercel deployment `dpl_6yruMqjZhQyiYZr3cng4qmurV3wD` is READY with target `production` for that main commit. The deployment followed the PR merge; this inspection did not initiate it.
- The current-main port of the active server/runtime first-party-only boundary is in draft PR #233, head `6e7104191e38e1abbb0089381fd8266d7a9a0beb`. At this update, five of seven PR checks passed; Build and Enterprise CI validation and Daisy Render Image Validation were still running. Its Vercel preview `dpl_8EVqqeQ5t7MWfiSE6fDQ9fBYaUkg` is READY with no production target.
- PR #233 removes the active Gemini server adapter, OpenAI outreach fallback, and remote Stage 14 evaluator/signer path; its release-safety and first-party fail-closed tests passed. It deliberately does not claim to remove legacy Android Gemini clients or extracted legacy assets. The repository-wide first-party-only requirement therefore remains INCOMPLETE until the active runtime change is fully validated and the Android/legacy shipping scope is resolved.
- This evidence-register update is PR #232, draft and unmerged. Its `verify`, `validate`, and `formal-evidence` checks passed; its Vercel preview `dpl_J3P9GrUbEf7gs3wXJzxtg1Ewatqr` is READY with no production target.

## Runtime follow-up — 2026-12-01 15:46 UTC

- Vercel's 24-hour runtime-error aggregation returned one group, `Application exited with code 1`, with 8 occurrences across 8 users on `/api/enterprise/problems`, `/api/enterprise/session`, and `/api/enterprise/[...path]`. Its last occurrence was `2026-12-01T15:15:17Z` on older deployment `dpl_B8CpFzEYVm9gwJLmYJmsLqZ2LyBB`, before PR #231 merged at `15:27:40Z`.
- For current production deployment `dpl_6yruMqjZhQyiYZr3cng4qmurV3wD`, no error/fatal log records were returned in the 50-minute query window, and no aggregated runtime errors were returned in the latest 15-minute window.
- This is early post-merge evidence, not proof that the issue is permanently resolved. Keep runtime closure PARTIAL until an authenticated application smoke test and continued error-free observation are recorded. The connected read-only web reader could not retrieve the unauthenticated session endpoint directly, so no HTTP smoke-test result is claimed.

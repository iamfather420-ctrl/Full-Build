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
| Worker identity and dispatch | Public API reports `worker_dispatch: NOT_CONNECTED`; worker methods are internal interfaces | **Blocking** | Implement separately authenticated worker identity, signed dispatch, tenant-bound claims, replay protection, and revocation |
| Execution isolation | Legacy `src/solutions/SolutionPipeline.ts` uses hard-coded tenant state, global persistence/singletons, and a marketplace publication probe | **Blocking** | Replace with explicit tenant-scoped repositories and a side-effect-free execution profile; prove network, filesystem, process, resource, and cross-tenant restrictions |
| Stage evidence and verification | Stage receipt schema and source-hash-bound persistence exist | Partial | Bind each receipt to a real worker execution, immutable source digest, stage order, independent verifier result, and signed evidence chain |
| Customer evidence delivery | Tenant-scoped job read exists; complete customer evidence projection/audit API is not established | **Blocking** | Implement least-privilege customer evidence endpoints, redaction, retention/deletion, export, and audit history |
| Runtime hosting | Previous hosting audit found no Vercel project linked to Full-Build and no dedicated SolveX enterprise service on Render | **Blocking** | Select and approve a dedicated enterprise runtime; do not reuse Daisy staging or Discover Engine |
| Backup and recovery | Backup workflow exists in repository | Not proven operational | Perform and retain a successful restore drill, RPO/RTO measurements, and rollback test |
| Monitoring and operations | Operational controls and support evidence incomplete | **Blocking** | Add health/readiness separation, logs/metrics/alerts, incident response, on-call ownership, rate limits, abuse controls, and runbooks |
| Commercial controls | Payments remain disabled; marketplace is outside the enterprise execution path | Intentionally restricted | Keep disabled until separate commercial authorization and control evidence exist |
| BDC evidence pack | This register plus architecture and rollout documentation | In progress | Add verified security, continuity, support, SLA, onboarding, and financial/business materials; do not claim certification or readiness without evidence |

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
1. Define a dedicated worker principal distinct from a customer principal.
2. Verify signed identity claims (issuer, audience, subject, expiry, tenant, job, worker, and execution profile).
3. Reject missing, expired, replayed, wrong-tenant, wrong-job, or revoked credentials.
4. Use a signed, bounded dispatch envelope with immutable source and worker-image digests.
5. Ensure public customer routes cannot start workers or submit worker receipts.
6. Prove crash recovery, retry idempotency, cancellation, and worker revocation.

**Gate:** no execution until identity and dispatch are independently tested.

### 3. Tenant-safe solution execution
1. Do not call the legacy pipeline directly.
2. Replace global/singleton persistence with explicit tenant-scoped repository interfaces.
3. Separate pure solution generation from proof persistence, marketplace, billing, publication, and deployment.
4. Make each stage produce a real receipt bound to the job, tenant, worker, source digest, and stage definition.
5. Stop immediately on failed or blocked stages; never synthesize missing receipts.
6. Prove isolation with adversarial two-tenant tests and a digest-pinned sandbox.

**Gate:** no result may enter review unless every required stage has a valid receipt and independent verification.

### 4. Verification and customer evidence
1. Run independent verification over the exact source/evidence digest.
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

## Current decision

**Continue implementation; do not activate production.** The current main branch has a successful CI run, but worker dispatch, safe tenant-scoped execution, complete customer evidence delivery, dedicated hosting, and operational recovery/support evidence remain open.
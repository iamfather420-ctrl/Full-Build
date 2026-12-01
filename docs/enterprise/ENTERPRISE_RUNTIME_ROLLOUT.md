# SolveX enterprise runtime boundary — rollout status

## Scope
This track is the SolveX B2B/enterprise application only. Daisy model hosting, local inference, Daisy OS, and Daisy staging are explicitly out of scope.

## Implemented in this branch
- The enterprise principal is derived only from the existing OIDC session and server-verified active tenant claims.
- Authenticated tenant-scoped problem intake is implemented and fails closed without its dedicated enterprise database credential.
- Explicit human review decisions are persisted. Only verified OWNER and ADMIN roles can accept a problem for analysis.
- An accepted problem can be explicitly converted into one tenant-scoped solution job. Database constraints prevent duplicate jobs per tenant/problem.
- A fully passed job requires a second, separately persisted OWNER/ADMIN review before it can be marked HUMAN_REVIEW_ACCEPTED for customer review only.
- Each queued job is initialized with all 21 pipeline stage records. Tenant-scoped job reads return the actual persisted stage statuses.
- Internal worker-side methods require a digest-pinned worker image and explicit tenant-isolation/side-effect-disabled assertions. Stage receipts are source-hash-bound, bounded, redacted customer evidence and can be recorded only once.
- A completed 21-stage run transitions to REVIEW_REQUIRED. A separate OWNER/ADMIN decision can accept it for customer review or reject it; acceptance grants no sale, publication, purchase, deployment, or execution authority.

## Verified architecture facts and remaining boundaries
- The current `server.ts` `/readyz` implementation is Daisy-model-specific. It is not an enterprise readiness check.
- The shared API router mounts OIDC authentication and active tenant membership resolution before enterprise routes.
- The legacy `src/solutions/SolutionPipeline.ts` contains 21 stages but is not safe to invoke for enterprise tenants: it writes proof records under hard-coded `TENANT_SOVEREIGN_ROOT`, mutates global durable/SQLite state, uses singleton marketplace state, and stage 21 probes marketplace publication.
- Therefore, solution jobs are queued only after explicit human approval; worker dispatch remains NOT_CONNECTED. The legacy pipeline is not called until it accepts an explicit tenant context and side-effect-free execution profile.
- `MarketplaceEngine` remains outside the live multi-tenant enterprise path.
- `AgateNodeIdentityService` still requires an authoritative entitlement verifier and runtime secrets.
- Crystal Clear Box still requires a complete tenant-scoped customer evidence API.

## Release gates — enterprise application only
Daisy hosting and the OS/node layer are out of scope for this track.

1. Apply reviewed Neon migrations 0005 and 0006 on the enterprise branch after a backup.
2. Create `solvex_enterprise_runtime` without ownership, superuser, or RLS bypass. Grant only the privileges in those migrations.
3. Set `SOLVEX_ENTERPRISE_DATABASE_URL` in the enterprise service secret manager. Never commit it.
4. Run `scripts/verify_enterprise_tenant_isolation.sh` against that disposable branch with `SOLVEX_ENTERPRISE_ISOLATION_TEST_CONFIRM=DISPOSABLE_ENTERPRISE_ONLY`.
5. Set the worker id, digest-pinned image, source SHA-256, and `SOLVEX_ENTERPRISE_WORKER_KEY` (32+ characters) on the enterprise service only.
6. Dispatch with `POST /api/enterprise/internal/solution-jobs/:jobId/run`. The worker key is required. Tenant id is a header, not a body field, and RLS still hides other tenants.
7. Keep marketplace publication, payments, and external oracle attestation blocked until a separate authorization exists. A scored job is not a sale.

## Current truthful status
The tenant-scoped intake, human review, solution-job queue, customer evidence projection, and worker dispatch are implemented. The worker scores a problem inside the verified tenant and does not call the legacy pipeline. Oracle attestation and marketplace publication return BLOCKED, so a normal job does not become `REVIEW_REQUIRED` and final acceptance cannot grant publication. Migrations are not applied automatically. No live two-tenant RLS run is included in source. `/api/enterprise/readyz` stays `not_ready` until the enterprise database credential and schema probe succeed. This is not a production approval.


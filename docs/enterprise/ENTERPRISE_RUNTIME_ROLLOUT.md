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

## Release gates — fail closed
1. Apply reviewed additive Neon migrations 0005 and 0006 through the approved migration workflow after reviewing the target branch and backup.
2. Run two-tenant RLS integration tests against the actual enterprise runtime role for problems, reviews, jobs, and stage evidence.
3. Implement a separately authenticated worker identity and dispatch service; prove tenant binding, digest-pinned isolation, no network/side effects, and crash/retry behavior.
4. Refactor the 21-stage pipeline to accept explicit tenant-scoped repositories and emit actual stage receipts without global singleton or marketplace side effects.
5. Publish only solutions whose proof bundle is VERIFIED and whose customer evidence passes Crystal Clear Box projection, after separate human authorization.
6. Implement authoritative entitlement verification and connect AGATE header verification/replay protection before per-node work.
7. Add integration tests for cross-tenant access, replay rejection, persistence restart readback, worker failure, rollback, and evidence redaction.
8. Keep enterprise runtime separate from Daisy services. Never reuse Daisy staging or Daisy-specific container images.
9. Configure runtime secrets only after the enterprise service and key backup/recovery are selected. Never commit or log secrets.
10. Attach `uarefake.space` only after the independent enterprise service passes deployment and smoke tests.

## Current truthful status
The tenant-scoped intake, human-review decision, and solution-job queue boundaries are implemented in source. The migration is not automatically applied by this change. Worker dispatch and actual pipeline execution remain NOT_CONNECTED. No customer solution, marketplace offer, purchase, node enrollment, deployment, or production readiness is claimed.

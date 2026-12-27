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
- Therefore, solution jobs are queued only after explicit human approval. The legacy pipeline is not called.
- `MarketplaceEngine` remains outside the live multi-tenant enterprise path.
- Customer evidence stays withheld until a persisted source artifact, a separate verifier attestation, human acceptance, and 21 passing stage receipts all exist.

## Release gates — enterprise application only
Daisy hosting and the OS/node layer are out of scope for this track.

1. Apply reviewed Neon migrations 0005, 0006, 0007, and 0008 on the enterprise branch after a backup.
2. Create `solvex_enterprise_runtime` without ownership, superuser, or RLS bypass. Grant only the privileges in those migrations.
3. Set `SOLVEX_ENTERPRISE_DATABASE_URL` only on the API service. Set `SOLVEX_ENTERPRISE_WORKER_DATABASE_URL` on the isolated worker using the dedicated `solvex_enterprise_worker` login, and set `SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL` for the worker replay-nonce store. Never reuse the runtime or verifier credentials and never commit database URLs.
4. Apply reviewed migrations in order on the intended branch after a backup. Migration `0029_mmti_track_queue_rls_policy_repair.sql` closes the dual-track queue policy OR-bypass: the runtime role remains tenant-scoped, while the worker role can see only `CUSTOMER_EXECUTION` rows and never `RECURSIVE_MEMORY`. Migration `0030_repair_business_node_service_role_grants.sql` restores the existing business-node least-privilege contract: only the tenant-scoped runtime can access mesh tables, with explicit column-level updates; worker, verifier, and control roles have no direct mesh-table grants. Neither migration rewrites application rows, and neither is auto-applied by startup.
5. Run `scripts/verify_enterprise_migrations.sh` and `scripts/verify_enterprise_tenant_isolation.sh` against a disposable branch. Both require explicit disposable-branch confirmation. Confirm the MMTAI queue policies are role-scoped, no queue policy is granted to `PUBLIC`, and non-runtime roles have no direct business-node mesh-table privileges.
6. Configure the dispatch issuer, audience, sandbox-policy digest, image allowlist, and public keys. The worker presents a signed one-time dispatch. It cannot choose tenant, role, source pin, or image.
7. Keep marketplace publication, payments, and independent verification separate. A scored job is not a sale and is not a verifier attestation.

## Current truthful status
The tenant-scoped intake, human review, solution-job queue, signed worker-dispatch boundary, independent verifier attestation boundary, and server-side scoring path are implemented. Worker scoring now requires a separate worker data-plane credential and a separate worker replay-control credential; the API runtime credential is never used as a worker fallback. Scoring uses the signed tenant and does not call the legacy pipeline or record its own verifier attestation. Oracle attestation remains blocked, so a normal scored job stops before `REVIEW_REQUIRED`. Customer evidence is not released before artifact, verifier, and human-review gates. Migrations are not applied by this commit. No live two-tenant RLS run was executed here: this environment had no enterprise database URL and no `psql`. `/api/enterprise/readyz` stays `not_ready` until the enterprise database credential and schema probe succeed. This is not a production approval.


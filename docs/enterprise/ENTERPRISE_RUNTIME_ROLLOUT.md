# SolveX enterprise runtime boundary — rollout status

## Scope
This track is the SolveX B2B/enterprise application only. Daisy model hosting, local inference, Daisy OS, and Daisy staging are explicitly out of scope.

## Implemented in this branch
- Added `src/enterprise/http.ts` with a server-side enterprise principal resolver.
- The principal is derived only from the existing OIDC session and server-verified active tenant claims.
- The authenticated `GET /api/enterprise/session` endpoint exposes the minimum tenant context and explicitly reports downstream business capabilities as `NOT_CONNECTED`.
- Mounted the route after the shared authentication middleware in `src/server/apiRouter.ts`.
- Added unit tests for authenticated access, cross-user tenant claim rejection, missing tenant, and missing role.

## Verified architecture facts
- The current `server.ts` imports the shared `apiRouter`, but its `/readyz` implementation is Daisy-model-specific. It is not an enterprise readiness check.
- The shared API router mounts OIDC authentication and active tenant membership resolution before the enterprise route.
- `SolutionPipeline` contains a 21-stage proof/sandbox flow. It is not yet exposed as an authenticated tenant-scoped enterprise submission API.
- `MarketplaceEngine` currently uses the in-memory durable store and local SQLite paths, including a bootstrap offer. It must not be exposed as a live multi-tenant marketplace.
- `AgateNodeIdentityService` requires an authoritative entitlement verifier and runtime secrets. It is not yet mounted at an HTTP execution boundary.
- Crystal Clear Box rejects unverified proof bundles and projects an allowlist, but its current pipeline wiring does not constitute a complete customer product API.

## Release gates — fail closed
1. Add reviewed, additive Neon migrations for enterprise problem submissions, tenant-scoped solution jobs, verification runs, offers, orders, and audit events. Do not use the existing generic migration fallback.
2. Implement server-side repositories that bind every read/write to the verified tenant context and prove RLS isolation with separate tenant principals.
3. Expose problem submission only after the persistence and authorization gates pass.
4. Invoke the 21-stage pipeline in an isolated worker with a digest-pinned sandbox image; preserve every stage's actual PASS/FAIL/BLOCKED evidence.
5. Publish only solutions whose proof bundle is VERIFIED and whose customer evidence passes Crystal Clear Box projection.
6. Implement authoritative entitlement verification and connect AGATE header verification/replay protection before per-node work.
7. Add integration tests for cross-tenant access, replay rejection, persistence restart readback, worker failure, rollback, and evidence redaction.
8. Create a separate enterprise deployment profile and service. Do not repurpose `daisy-haminja-staging` or `Dockerfile.render-daisy`.
9. Configure runtime secrets only after the target enterprise service is selected and key backup/recovery is established. Never commit or log secrets.
10. Attach `uarefake.space` only after the independent enterprise service passes deployment and smoke tests.

## Current truthful status
The authenticated tenant-session boundary is implemented in this branch. Problem intake, solution generation, sandbox orchestration, marketplace orders, and AGATE node enrollment remain `NOT_CONNECTED`. No business data is accepted by this route. No customer deployment, purchase, node enrollment, or production readiness is claimed.

# SOLVEX guest runner deployment contract

The guest runner is a private execution service. It is never exposed to browsers. Only the Kinetic control plane may call `POST /execute`, using a signed, one-time Ed25519 dispatch. On Render, provision it as a **Private Service** (not a public Web Service); do not attach a public hostname or allow public ingress. Kinetic and the runner must communicate over the workspace's private network.

## Required infrastructure

1. A dedicated remote Docker Engine used only by this guest runner. It must not host production services, customer workloads, or other tenants' containers.
2. Mutual TLS client authentication to that engine. Mount the CA certificate, client certificate, and private key only into the guest runner service.
3. Build `Dockerfile.guest-sandbox`, push it to the trusted image registry, resolve the resulting immutable SHA-256 digest, and preload that exact digest on the dedicated Docker host.
4. Apply migrations `0012_guest_pre_purchase_isolation.sql` and `0013_guest_runner_dispatch_nonce.sql` on the approved database branch.
5. Apply `0015_guest_test_catalog_artifact_binding.sql` before creating any approved product-to-artifact binding. This migration creates no approved rows.
6. Apply `0018_customer_job_bound_guest_testing.sql` before enabling customer-owned Stage 4 trials. It adds short-lived tenant-scoped grants, exact-artifact bindings, durable customer test receipts, and explicit customer-trial consent. It does not enable execution or authorize release.
7. Apply `0019_anonymous_guest_workspace.sql` and then `0020_anonymous_guest_workspace_acl.sql` before deploying the anonymous workspace API. Migration 0019 creates only the short-lived opaque workspace-session table with forced RLS. Migration 0020 removes inherited broad privileges and grants the runtime role only SELECT, INSERT, and UPDATE of the submission and last-seen counters. Neither migration creates a Neon Auth user, guest identity, OTP, membership, or login.
8. Use a dedicated `solvex_enterprise_worker` database credential for guest-run session/run access. Do not use an owner, superuser, or RLS-bypass credential.
9. Create a separate read-only private-object-storage credential for the guest runner. The runner does not need artifact write access.

Apply migrations in numeric order on the approved database branch. Validate each migration and forced-RLS behavior on a disposable branch before production. Do not enable execution merely because migrations apply.

## Guest runner service environment

- `PORT=10002`
- `SOLVEX_GUEST_RUNNER_DATABASE_URL`: dedicated worker-role connection string.
- `SOLVEX_GUEST_RUNNER_ISSUER`: exact trusted control-plane issuer.
- `SOLVEX_GUEST_RUNNER_AUDIENCE`: exact runner audience.
- `SOLVEX_GUEST_RUNNER_PUBLIC_KEYS`: JSON object mapping key IDs to Ed25519 public-key PEM values. Never put a private key here.
- `SOLVEX_GUEST_SANDBOX_POLICY_SHA256=39c3fca73f6d26e8f5200d45dd67dc517dbc264907292df6fc0a753993c40f40`
- `SOLVEX_GUEST_SANDBOX_IMAGE`: immutable image reference, including `@sha256:<64 hex>`.
- `SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES`: exact allowlist containing the configured image digest.
- `SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ENDPOINT`
- `SOLVEX_GUEST_RUNNER_ARTIFACT_S3_BUCKET`
- `SOLVEX_GUEST_RUNNER_ARTIFACT_S3_REGION`
- `SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ACCESS_KEY_ID`: read-only storage key.
- `SOLVEX_GUEST_RUNNER_ARTIFACT_S3_SECRET_ACCESS_KEY`: read-only storage secret.
- `SOLVEX_GUEST_RUNNER_ARTIFACT_STORAGE_PROFILE`
- `DOCKER_HOST=tcp://<dedicated-engine-host>:2376`
- `DOCKER_TLS_VERIFY=1`
- `DOCKER_CERT_PATH`: mounted directory containing `ca.pem`, `cert.pem`, and `key.pem`.
- `SOLVEX_GUEST_DOCKER_ENGINE_ID`: exact Docker Engine ID provisioned for this dedicated host. The runner checks this identity during readiness and immediately before every execution.
- The certificate directory must be mounted read-only. It must contain non-empty regular files `ca.pem`, `cert.pem`, and `key.pem`; symlinks are rejected. The client private key must not be group/world-readable and must be readable by the runner process.
- `DOCKER_HOST` must be a remote `tcp://host:2376` endpoint. Unix sockets, loopback endpoints, missing certificates, disabled TLS verification, and missing engine identity fail closed.

The service refuses execution without remote Docker mutual TLS. Its `/healthz` endpoint checks that the Docker engine responds and the exact pinned sandbox image is already present. The runner uses `--pull=never`; it does not fetch or execute mutable image tags at request time.

## Kinetic control-plane environment

Only the trusted Kinetic control plane receives the Ed25519 private signing key:

- `SOLVEX_GUEST_RUNNER_ISSUER`
- `SOLVEX_GUEST_RUNNER_AUDIENCE`
- `SOLVEX_GUEST_RUNNER_KEY_ID`
- `SOLVEX_GUEST_RUNNER_URL`: private service URL used by Kinetic for `/healthz` and `/execute`.
- `SOLVEX_GUEST_RUNNER_PRIVATE_KEY`
- `SOLVEX_GUEST_SANDBOX_POLICY_SHA256`
- `SOLVEX_GUEST_SANDBOX_IMAGE`
- `SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES`

Never configure `SOLVEX_GUEST_RUNNER_PRIVATE_KEY` on the guest runner service.

## Execution contract

The signed dispatch binds one guest tenant, session, run, product, artifact SHA-256, private object key, sandbox image digest, policy digest, nonce, issuer, audience, and a maximum 120-second validity window. The runner atomically changes the matching tenant-scoped run from `queued` to `running` while persisting the nonce. A replay or mismatched session/run/artifact fails closed.

The artifact is fetched from the private tenant namespace and must be stored beneath the exact signed run ID. The sandbox receives only the artifact bytes and guest-provided test input over stdin. It runs as UID/GID 65534 with no network, a read-only root filesystem, ephemeral `/tmp`, all Linux capabilities dropped, no-new-privileges, Node's permission model, and bounded memory/CPU/PIDs/time/output.

A successful run receipt means only that the guest artifact passed its supplied test input in this constrained environment. It is not independent verification, production authorization, approval for delivery, marketplace publication, or purchase authorization.

**Enterprise JIT candidate and source-evidence artifacts are separate.** The JSON source-evidence record in `solution_job_artifacts` is never executed. The exact Kinetic JIT source is transported only between trusted services, digest-checked, and stored privately in `solution_job_jit_candidates`. Stage 4 grants bind to that candidate ID, digest, and policy. Stage 5 retrieves and re-hashes those same candidate bytes and requires the persisted Stage 4 receipt to match. Candidate source is never returned to the browser.

## Account-free pre-purchase workspace

The account-free workspace uses a short-lived opaque bearer token and persists only its hash in `solvex_enterprise.guest_workspace_sessions`. It does not create a Neon Auth user, legacy guest visitor, OTP, tenant membership, or login. The workspace is limited to five problem submissions per two-hour session. Customer problems and JIT jobs continue through the existing tenant-scoped enterprise tables and worker pipeline.

The old Neon Auth/guest-visitor route remains a legacy compatibility path. Do not mistake its setup or successful identity tests for proof that the new account-free workspace is live. A production browser/API test must confirm session creation, problem submission, status polling, and evidence readback.

The catalog endpoint returns only active storefront products with approved, non-revoked test bindings, and only public product ID, SKU, and name. It must not expose artifact locations, hashes, private variables, or customer evidence. A storefront product without an approved exact-artifact binding is not testable.

## Current production state — 2026-12-14

**Verified production database state:**
- Project `soft-grass-12820689`, default branch `production` (`br-super-bonus-aytupyu5`), is the production database used for the enterprise schema.
- Migration `0019_anonymous_guest_workspace.sql` has been applied. The `solvex_enterprise.guest_workspace_sessions` table exists with RLS enabled and forced.
- Migration `0020_anonymous_guest_workspace_acl.sql` has been applied. The runtime role can SELECT and INSERT, and update only `submission_count` and `last_seen_at`; it cannot DELETE, TRUNCATE, or update token hash/tenant identity fields.
- No Neon Auth user or account is created by this anonymous workspace path.

**Verified Render service topology:**
- The public site, terminal, Kinetic control plane, enterprise worker, and independent verifier are existing Render services.
- The terminal Render service is connected to `iamfather420-ctrl/solvex-terminal-ui` on `main`.
- Kinetic is connected to `iamfather420-ctrl/Full-Build` on `main`.
- The enterprise worker and independent verifier are separate services. Do not repurpose either as the guest runner.
- No dedicated guest-runner service appears in the current Render service inventory.
- The Kinetic deploy for the merged anonymous workspace backend was observed entering `build_in_progress`; it must be confirmed live and healthy before declaring the backend released.

**Merged/release sequence:**
- Backend PR #422 has been merged to `Full-Build/main`. Its Kinetic Render deployment was triggered automatically by the existing Render auto-deploy configuration.
- Terminal PR #54 and public-site PR #13 must be merged only after the backend is live and healthy; their existing Render auto-deploy configuration will deploy from `main`.
- The account-free UI rollout is not complete until the terminal and public-site deployments are both live and the browser/API round-trip is observed.

**Guest JIT execution remains blocked until all of the following are true:**
- Dedicated remote Docker Engine and mTLS certificates exist and are tested.
- Dedicated guest-runner service is provisioned privately and its read-only artifact-storage access is configured.
- Immutable sandbox image is built, digest-pinned, and preloaded on that dedicated Docker host.
- Runner public verification keys and Kinetic private signing configuration are installed in their respective services.
- Kinetic receives the private runner URL and all matching issuer/audience/image/policy settings.
- The runner `/healthz` returns `EXECUTION_VERIFIED` and `executionProbe=PASS` from Kinetic's network.
- A positive and negative end-to-end artifact execution test passes, including replay rejection and tenant isolation.
- Approved catalog bindings exist for actual approved artifacts. A product listing alone is not an executable artifact.

Do not set `SOLVEX_GUEST_EXECUTION_ENABLED=true` until every condition above is observed and recorded. A CI sandbox contract test is not a production execution test. A Stage 4 pass is not independent verification, approval for delivery, marketplace publication, purchase, payment, or release.

## Runner hardening — 2026-12-24

The guest-runner now validates the Docker boundary before execution:
- requires remote TCP Docker with `DOCKER_TLS_VERIFY=1`;
- rejects local sockets and loopback endpoints;
- checks the mounted CA/client certificate/private-key files are present, regular, non-empty, and not symlinks;
- rejects a client private key readable by group or other users;
- requires a configured dedicated Docker Engine ID and compares it with the connected daemon during health checks and immediately before artifact retrieval/execution;
- reports blocked readiness when any of these conditions is not satisfied.

Run `bun run test:guest-runner-config` to exercise the fail-closed configuration contract. This unit test does not establish that a production Docker host exists or prove live mTLS connectivity.


## Permanent runner contract — 2026-12-24

The guest runner process is a long-running private service (`services/guest-test-runner.ts`, image `Dockerfile.guest-test-runner`). It is not a GitHub Actions job. Listening is not readiness, and readiness is not continuous availability.

- `GET /livez` returns 200 when the process is up. It never reports `EXECUTION_VERIFIED`.
- `GET /healthz` and `GET /readyz` stay 503 until remote Docker mTLS, the pinned engine ID, the preloaded sandbox image, a real sandbox self-test, unexpired client certificates, and the receipt-signing key are all present.
- `GET /ops` reports this process's heartbeat and in-flight count. Forced RLS hides other tenants, so queue depth is reported as `NOT_VISIBLE_UNDER_FORCED_RLS` instead of a fabricated number.
- Authorized work still arrives only as a signed `POST /execute` dispatch. The runner does not poll the database and execute queued rows on its own. A poller would skip the signed authorization boundary.
- The atomic queued-to-running claim and one-time nonce are unchanged. A duplicate dispatch does not run twice.
- Lifecycle states `QUEUED`, `AUTHENTICATING`, `PROVISIONING`, `RUNNING`, `VERIFYING`, `COMPLETED`, `FAILED`, `TIMED_OUT`, and `CANCELLED` are stored in the receipt. The existing status check constraint is preserved: `succeeded`, `failed`, and `blocked`.
- A completed receipt is Ed25519-signed with `SOLVEX_GUEST_RUNNER_RECEIPT_PRIVATE_KEY`. That key is not the dispatch signing key and must not be given to Kinetic. Kinetic verifies with `SOLVEX_GUEST_RUNNER_RECEIPT_PUBLIC_KEYS` when that variable is set. Raw sandbox output is not stored; `outputSha256` is.
- Graceful shutdown marks in-flight work `blocked` with lifecycle `CANCELLED` and does not mark it completed. A hard kill can leave a row `running`. Forced RLS prevents this service from scanning other tenants to reap those rows. Recovery is a new authorized run, not a silent replay.
- `deploy/render/solvex-guest-runner.yaml` is a separate private-service blueprint (`pserv`, `plan: starter`, `autoDeploy: false`, health check `/livez`). It is not part of the live Kinetic `render.yaml`. Render free web services suspend and cannot host this runner. Render cannot provide the dedicated Docker engine. Do not set `SOLVEX_GUEST_EXECUTION_ENABLED=true` from this blueprint.

No production Render service was created by adding this blueprint. A service that cannot pass `/healthz` is not the production guest runner. CI Docker evidence is not a production receipt.

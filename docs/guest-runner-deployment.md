# SOLVEX guest runner deployment contract

The guest runner is a private execution service. Do not expose it directly to browsers. Only the Kinetic control plane may call `POST /execute`, using a signed, one-time Ed25519 dispatch.

## Required infrastructure

1. A dedicated remote Docker Engine used only by this guest runner. It must not host production services, customer workloads, or other tenants' containers.
2. Mutual TLS client authentication to that engine. Mount the CA certificate, client certificate, and private key only into the guest runner service.
3. Build `Dockerfile.guest-sandbox`, push it to the trusted image registry, resolve the resulting immutable SHA-256 digest, and preload that exact digest on the dedicated Docker host.
4. Apply migration `0012_guest_pre_purchase_isolation.sql`, then `0013_guest_runner_dispatch_nonce.sql`, on the approved database branch before enabling the service. The production branch already has the tenant-scoped guest session/run tables and nonce protection.
5. Apply `0015_guest_test_catalog_artifact_binding.sql` before creating any approved product-to-artifact binding. This migration creates no approved rows.
6. Apply `0018_customer_job_bound_guest_testing.sql` before enabling customer-owned Stage 4 trials. It adds short-lived tenant-scoped grants, exact-artifact bindings, durable customer test receipts, and extends the review decision constraint for explicit customer-trial consent; it does not enable execution or authorize release.
7. Use a dedicated `solvex_enterprise_worker` database credential for guest-run session/run access. Do not use an owner, superuser, or RLS-bypass credential.
8. Create a separate read-only private-object-storage credential for the guest runner. The runner does not need artifact write access.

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

The service refuses execution without remote Docker mutual TLS. Its `/healthz` endpoint also checks that the Docker engine responds and the exact pinned sandbox image is already present. The runner uses `--pull=never`; it does not fetch or execute mutable image tags at request time.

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

## Current production state — 2026-12-14

**Public guest identity infrastructure is provisioned on Neon production.**
- Neon Auth (Better Auth) is enabled on the production branch.
- `https://uarefake.space` is the trusted origin; localhost origins are disabled.
- Neon Data API is active for `solvex_guest_api`, with the `anonymous` database role and JWT role claim mapping.
- `guest_visitors` and `guest_dispatch_nonces` tables and their RPCs are present with forced RLS. Anonymous access has SELECT only; direct anonymous INSERT, UPDATE, and DELETE are not granted.
- SQL-level tests verified guest A can read its own visitor row, guest B cannot see guest A's row, a nonce is accepted once, nonce replay is rejected, and a tenant mismatch is rejected. Temporary test rows were removed.

**The public entry is deployed.**
- The terminal's `/guest-preview` route is linked from the home page with an unconditional “Enter as guest” action.
- The terminal's public guest Auth and Data API environment variables point to the production Neon endpoints.
- Terminal CI completed successfully and the Render terminal deployment is live.

**Customer-owned Stage 4 remains deliberately disabled.**
- Kinetic has the pinned sandbox policy digest configured and `SOLVEX_GUEST_EXECUTION_ENABLED=false`.
- Production migration `0018_customer_job_bound_guest_testing.sql` is still pending; it must be applied before deploying code that reads the candidate/grant/receipt tables.
- No dedicated guest-runner service or isolated remote Docker Engine with mTLS is provisioned.
- No production runner health check has returned `EXECUTION_VERIFIED` with `executionProbe=PASS`.
- Do not enable guest execution until all runner configuration, image digest, storage access, signing keys, and execution probes are verified.
- Kinetic continues to return `GUEST_PREVIEW_DISABLED` while the flag is false.

**Commercial and release gates remain separate.** Stage 4 success does not issue an independent attestation or authorize purchase, payment, publication, or release.
- Kinetic has the production guest Data API URL configured. `SOLVEX_GUEST_EXECUTION_ENABLED` is explicitly set to `false`; the Kinetic deployment is live.

**Guest JIT execution is not provisioned and must remain disabled.**
- No dedicated remote Docker Engine or mTLS certificates are provisioned.
- No dedicated Render guest-runner service exists.
- The Kinetic service still lacks `SOLVEX_GUEST_RUNNER_URL`, the Ed25519 guest-runner signing configuration, and the sandbox image/allowlist. The pinned `SOLVEX_GUEST_SANDBOX_POLICY_SHA256` is configured.
- Runner-specific read-only artifact-storage credentials and the preloaded immutable sandbox image on a dedicated Docker host are absent.
- The production catalog-binding table exists but has zero rows and zero approved bindings. The production `solution_job_artifacts` table currently has zero artifacts, so no real JIT artifact can be bound to a storefront product.

The public guest path can create an isolated identity once the browser flow is confirmed. It cannot yet create a product test session or execute guest JIT software because no approved product/artifact binding and no verified remote runner exist. Purchase, release, source delivery, and payments remain separate and disabled.

The SQL isolation and nonce tests are database-level tests using simulated JWT claims. A real browser-issued anonymous JWT and registration round-trip have not yet been confirmed. Do not describe that browser test as passed until it is observed.

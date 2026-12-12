# SOLVEX guest runner deployment contract

The guest runner is a private execution service. Do not expose it directly to browsers. Only the Kinetic control plane may call `POST /execute`, using a signed, one-time Ed25519 dispatch.

## Required infrastructure

1. A dedicated remote Docker Engine used only by this guest runner. It must not host production services, customer workloads, or other tenants' containers.
2. Mutual TLS client authentication to that engine. Mount the CA certificate, client certificate, and private key only into the guest runner service.
3. Build `Dockerfile.guest-sandbox`, push it to the trusted image registry, resolve the resulting immutable SHA-256 digest, and preload that exact digest on the dedicated Docker host.
4. Apply migration `0012_guest_pre_purchase_isolation.sql`, then `0013_guest_runner_dispatch_nonce.sql`, on the approved database branch before enabling the service.
5. Use a dedicated `solvex_enterprise_worker` database credential for guest-run session/run access. Do not use an owner, superuser, or RLS-bypass credential.
6. Create a separate read-only private-object-storage credential for the guest runner. The runner does not need artifact write access.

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

## Current state

The runner source, source-tenant-bound signed dispatch, sandbox harness, policy, and CI checks are staged in the current integration pull request. CI verifies signed dispatch binding, builds the runner and sandbox images, executes a positive guest artifact test, and rejects a filesystem escape. The service is not deployed. The dedicated remote Docker engine, its mutual-TLS credentials, the pushed sandbox image digest, and production migration have not been provisioned. Guest catalog approval and guest session issuance remain separate prerequisites.

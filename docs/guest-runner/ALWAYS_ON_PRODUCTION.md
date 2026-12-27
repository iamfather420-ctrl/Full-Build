# SOLVEX Always-On Production Guest Runner

## Status (2026-12-27)

The guest runner **implementation** is present and production-oriented:

- Lifecycle: QUEUED → … → COMPLETED / FAILED / TIMED_OUT / CANCELLED
- mTLS remote Docker validation (fail-closed)
- Cryptographically structured execution receipts
- IsolatedExecutionSandbox (network=none, read-only, non-root, limits)
- Health: `/livez` (liveness only) and `/readyz` / `/healthz` (execution-verified only when self-test passes)
- Atomic job claim, heartbeat, graceful shutdown
- Render private-service blueprint: `deploy/render/solvex-guest-runner.yaml`

It is **not** yet a permanently deployed always-on production service.

## Platform constraints (explicit)

1. **Render free web services suspend after inactivity** — they are not always-on.
2. **Render private services (pserv)** can stay up but **cannot run a nested Docker daemon**.
3. Therefore a true always-on isolated guest runner requires:
   - A paid Render private service (or equivalent always-on host) **plus**
   - A dedicated remote Docker engine reachable over TCP with mutual TLS
   - Certificates, engine identity, receipt signing key, Neon database URL, and artifact store credentials installed out-of-band

The blueprint sets `autoDeploy: false` until those external dependencies exist.

## Required environment (all must be present for readiness)

```
SOLVEX_GUEST_RUNNER_DATABASE_URL
SOLVEX_GUEST_RUNNER_ISSUER
SOLVEX_GUEST_RUNNER_AUDIENCE
SOLVEX_GUEST_RUNNER_PUBLIC_KEYS
SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES
SOLVEX_GUEST_SANDBOX_IMAGE          # must be digest-pinned @sha256:…
SOLVEX_GUEST_SANDBOX_POLICY_SHA256
DOCKER_HOST                         # tcp://…  (not loopback)
DOCKER_TLS_VERIFY=1
DOCKER_CERT_PATH                    # absolute path with ca.pem, cert.pem, key.pem
SOLVEX_GUEST_DOCKER_ENGINE_ID
SOLVEX_GUEST_RUNNER_RECEIPT_PRIVATE_KEY
SOLVEX_GUEST_RUNNER_RECEIPT_KEY_ID
SOLVEX_GUEST_RUNNER_WORKER_ID
# optional but recommended for artifact persistence
SOLVEX_GUEST_RUNNER_ARTIFACT_S3_*
```

## Deployment sequence

1. Provision a remote Docker host that accepts mTLS and pre-load the pinned sandbox image.
2. Generate/install client certificates and a receipt signing keypair.
3. Create the Neon (or equivalent) database with the existing `solvex_enterprise.guest_test_*` schema and tenant isolation.
4. Apply `deploy/render/solvex-guest-runner.yaml` (or equivalent) with the secrets above. Prefer a paid private service.
5. Confirm `/livez` returns alive and `/readyz` returns `EXECUTION_VERIFIED` only after a real sandbox self-test succeeds.
6. Run `node scripts/guest-runner-acceptance.mjs --base-url <url>`.
7. Only after a real authorized job produces a signed receipt may the service be treated as production-ready.

## Acceptance

See `scripts/guest-runner-acceptance.mjs` for the 20 required proofs.  
No simulated execution or mock receipts are accepted.

## CAPABILITY ≠ AUTHORITY ≠ AUTHORIZATION ≠ EXECUTION

The runner will not execute merely because a solution was generated.  
It requires a correctly signed, short-lived dispatch token, a queued run row, marketplace/authorization rules already enforced upstream, and successful isolation.

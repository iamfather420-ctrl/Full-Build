# SOLVEX Production Integration Package

Authoritative repo: `iamfather420-ctrl/Full-Build` @ `main` (includes #530 MMTAI dual-rail, #532 guest-runner path, #533 auth-chain).

This document is the deploy checklist. **Never place secret values in git, logs, or tickets.**

## 1. Guest runner service

**Blueprint:** `deploy/render/solvex-guest-runner.yaml`  
**Entrypoint:** `services/guest-test-runner.ts` (`PORT` default 10002)  
**Images:** `Dockerfile.guest-test-runner`, `Dockerfile.guest-sandbox`

### Process contract

| Endpoint | Meaning |
|----------|---------|
| `GET /livez` | Process up only (`LIVENESS_ONLY`). Never means execution-ready. |
| `GET /readyz` / `/healthz` | `EXECUTION_VERIFIED` only after real sandbox self-test; otherwise `NOT_EXECUTION_VERIFIED` with explicit `missing[]`. |

Listening is **not** always-on and **not** marketplace release authorization.

### Required environment (names only)

```
PORT
SOLVEX_GUEST_RUNNER_DATABASE_URL
SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER
SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE
SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID
SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS # reuse existing dispatcher trust set (JSON kid -> PEM)
SOLVEX_GUEST_SANDBOX_IMAGE              # must be digest-pinned name@sha256:…; defaults to its own one-image allowlist
SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256 # reuse existing 64-hex policy digest
DOCKER_HOST                             # tcp://host:2376  (not unix socket, not loopback)
DOCKER_TLS_VERIFY=1
DOCKER_CERT_PATH                        # dir with ca.pem, cert.pem, key.pem (key mode 0400/0600)
SOLVEX_GUEST_DOCKER_ENGINE_ID           # pinned engine identity
SOLVEX_GUEST_RUNNER_RECEIPT_PRIVATE_KEY # Ed25519 PKCS8 PEM
SOLVEX_GUEST_RUNNER_RECEIPT_KEY_ID
# Worker ID is generated at process start; no operator-supplied value is required.
# Artifact store (read path used by runner)
SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ENDPOINT
SOLVEX_GUEST_RUNNER_ARTIFACT_S3_BUCKET
SOLVEX_GUEST_RUNNER_ARTIFACT_S3_REGION
SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ACCESS_KEY_ID
SOLVEX_GUEST_RUNNER_ARTIFACT_S3_SECRET_ACCESS_KEY
SOLVEX_GUEST_RUNNER_ARTIFACT_STORAGE_PROFILE
```

The dispatcher reuses Kinetic's existing enterprise dispatch issuer, audience, key ID, and private key (`SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER`, `SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE`, `SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID`, `SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY`). The runner receives the matching issuer/audience/key ID and public-key map under those same established names, plus the existing enterprise sandbox policy digest. The single digest-pinned sandbox image is its own allowlist entry, so a duplicate allowlist variable is unnecessary. Worker identity is generated at process start unless explicitly overridden.

Artifact storage still requires a **separate read-only S3 credential** for the runner; do not reuse Kinetic's write-capable access key.

### Secret formats

| Secret | Format |
|--------|--------|
| Dispatch public keys | JSON object: `{ "kid-1": "-----BEGIN PUBLIC KEY-----\n…" }` |
| Receipt private key | Ed25519 PKCS#8 PEM containing `BEGIN PRIVATE KEY` |
| Docker client key | PEM; filesystem must not be group/world-readable |
| Sandbox image | Registry ref **plus** `@sha256:` 64-hex digest |
| Policy | lowercase 64-hex SHA-256 of isolation policy blob |

### Fail-closed execution path (not only health)

The execute path rejects when any of the following fail: missing dispatch JWT claims, wrong issuer/audience/scope, expired token, unknown kid, signature fail, cross-tenant artifact key, image not on allowlist, policy digest mismatch, mTLS/engine ID invalid, receipt key absent, DB claim/settle failure, storage get failure. Invalid material never produces a successful signed receipt with `passed: true`.

### Remote Docker mTLS

1. Dedicated TCP Docker API (not nested daemon on Render free web).
2. Mutual TLS; engine ID pinned in env.
3. Pre-load allowlisted sandbox image by digest.
4. Network=none, non-root, read-only root, dropped caps, CPU/memory/PID/time limits (sandbox module).

### Render

- Prefer **paid private service** (`pserv`); free web suspends → not always-on.
- `autoDeploy: false` until secrets + engine installed out of band.
- Do not claim always-on without paid host **and** dedicated engine.

Acceptance: `node scripts/guest-runner-acceptance.mjs --base-url <url>` (SKIPs that remain after secrets must not be treated as PASS).

## 2. Enterprise runtime / worker

| Role | Env |
|------|-----|
| API runtime | `SOLVEX_ENTERPRISE_DATABASE_URL` → role `solvex_enterprise_runtime` |
| Worker | `SOLVEX_ENTERPRISE_WORKER_DATABASE_URL` → `solvex_enterprise_worker` |
| Worker control / replay | `SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL` |
| Kinetic | `SOLVEX_KINETIC_URL` (https origin only), `SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN` |

Migrations: `packages/db/migrations/` through current main (including 0026–0031 MMTAI dual-rail). Apply only with backup + explicit authorization. RLS policies require `app.tenant_id` session GUC.

## 3. Marketplace and payments

- Catalog: `GET /api/enterprise/marketplace/catalog` → `AUTHORITATIVE_PUBLISHED_CATALOG`
- Publication requires draft-ready, product correctness VERIFIED, positive `price_cents`
- Entitlements: `POST /api/enterprise/purchase-entitlements/verified` only (no card processor)
- All enterprise responses: `payments_enabled: false`
- Guard: `node scripts/assert-payments-disabled.mjs`

## 4. Cross-surface origin map

| Surface | Repo | Must point at |
|---------|------|----------------|
| Public marketing + catalog | `iamfather420-ctrl/.com` | `VITE_SOLVEX_MARKETPLACE_CATALOG_URL` → Full-Build `/api/enterprise/marketplace/catalog` |
| Operational terminal | `iamfather420-ctrl/solvex-terminal-ui` | Enterprise/OIDC bases for uarefake.space |
| APK | `iamfather420-ctrl/Solvex-Hub` | `FullBuildEnterpriseClient.baseUrl` → Full-Build HTTPS origin |
| Engine | Full-Build | Kinetic + guest runner + enterprise |

Hub already contains `EnterpriseProductContract.kt` (digest gate before use). Catalog visibility is never guest-execution authority.

## 5. Signing key rotation

1. Generate new Ed25519 keypair; assign new `kid`.
2. Add public key to `SOLVEX_GUEST_RUNNER_PUBLIC_KEYS` / dispatcher trust set **before** switching private key.
3. Deploy private key + `RECEIPT_KEY_ID` to runner.
4. Keep prior public keys until all outstanding short-lived tokens expire.
5. Never log PEM material.

## 6. What is already on main (do not re-implement)

- Guest runner lifecycle, mTLS validation, receipt signing, acceptance harness
- MMTAI dual-rail + Daisy recursive memory (#530)
- Payments-disabled assertion
- Marketplace candidate → publication eligibility rules
- Solvex-Hub enterprise consumer client on Hub `main`

## 7. Authorization-only remaining actions

1. Install guest-runner secrets + remote mTLS Docker engine + pinned sandbox image.
2. Enable Render (or equivalent) private service with those secrets; confirm `/readyz` → `EXECUTION_VERIFIED` after real self-test.
3. Confirm Neon enterprise roles/migrations on the intended branch (owner-operated).
4. Set production HTTPS origins on `.com`, terminal, and Hub `baseUrl`.
5. Close Dependabot Actions PR #531 without merging (zero-Actions policy).
6. Rebase/merge Android builder PRs only after dedicated Android Docker lane exists.

No simulated execution. CAPABILITY ≠ AUTHORITY ≠ AUTHORIZATION ≠ EXECUTION.

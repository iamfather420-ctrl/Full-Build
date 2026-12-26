# Vercel Sandbox dispatch adapter integration contract

Status: design and implementation boundary. This document does not enable guest execution.

## Deployment split

- Render remains the SOLVEX control plane: intake, constraints, signed dispatch issuance, tenant-scoped queue/run persistence, authorization, independent verification, and marketplace decisions.
- Vercel Sandbox is an isolated execution provider only. It does not become the authority for tenant identity, authorization, release, payment, or marketplace eligibility.
- The existing Vercel persistent Docker sandbox is infrastructure, not yet a connected guest-runner transport.

## Existing contracts that must remain unchanged

The current `services/guest-test-runner.ts` performs the following before execution:

1. Rejects caller-supplied authority fields.
2. Verifies the signed dispatch token, issuer, audience, key ID, scope, policy digest, image allowlist, nonce, and 120-second lifetime.
3. Verifies the input-fingerprint receipt key.
4. Claims exactly one queued run under tenant-scoped database context, requiring an active, unexpired session and matching product/artifact.
5. Fetches the artifact from the source tenant namespace using its expected SHA-256.
6. Validates UTF-8 source and the 10 MiB bound.
7. Executes the digest-pinned image with bounded resources.
8. Persists lifecycle and a signed receipt; independent verification remains a separate downstream operation.

The adapter must not move or weaken these checks.

## Adapter boundary

Implement the provider behind a narrow execution interface called only after the existing dispatch and artifact checks. The provider input must be derived from verified claims and the verified artifact bytes, never from caller-provided identity fields.

The provider must return the existing `SandboxResult` semantics: pass/fail, timeout, exit code, bounded output, OOM indication, memory limit, and error. The existing receipt builder and signer remain authoritative.

### Required Vercel provider behavior

- Authenticate using server-side Vercel credentials only; never pass tokens in command arguments or logs.
- Retrieve the specifically configured sandbox by stable identifier/name. Do not silently create a different sandbox if lookup fails.
- Verify the sandbox identity and expected runtime configuration before running commands.
- On resume, start Docker using the provisioned startup hook and verify Docker Engine identity/version.
- Verify the exact allowlisted digest-pinned image is present; never pull an arbitrary image or accept a mutable tag.
- Run the existing hardened Docker invocation inside the sandbox. Preserve network isolation, read-only root, dropped capabilities, non-root UID, pids/CPU/memory/time/output limits, and no-pull behavior.
- Bound command execution and output collection. Treat provider timeout, sandbox expiration, resume failure, daemon failure, and partial output as blocked/failed execution, never as success.
- Return only execution observations. The control plane signs and persists receipts.

## Readiness and rollout gates

Readiness must be BLOCKED unless all of these are independently observed:

1. Provider credentials and configured sandbox identity are valid.
2. The configured sandbox is retrievable and its identity matches the pinned resource.
3. Resume/startup hook succeeds and Docker daemon is healthy.
4. Docker Engine identity matches the configured expected identity.
5. The digest-pinned guest image is present and matches its expected digest.
6. An end-to-end harmless probe runs through the same Docker restrictions and returns the expected structured result.
7. Tenant-scoped artifact retrieval, dispatch replay rejection, receipt signature verification, persistence, and independent verifier integration tests pass.

A Vercel SDK adapter unit test with mocks is not proof of live isolation. A Docker smoke test alone is not proof of dispatch-to-receipt integration.

## Explicitly prohibited until all gates pass

- Do not set `SOLVEX_GUEST_EXECUTION_ENABLED=true`.
- Do not remove the existing fail-closed readiness gate.
- Do not accept unsigned dispatches or provider-supplied tenant/role/authority fields.
- Do not authorize release, marketplace publication, or payments from a runner receipt alone.
- Do not claim production guest execution is connected or verified.

## Current blocker

The GitHub source shows the runner still hard-requires dedicated remote Docker mTLS through `validateGuestDockerMtls()` and `IsolatedExecutionSandbox.execute()`. The Vercel SDK package is not currently a dependency. The account/team authorization flow previously returned expired consent links, so live account access and SDK-level resource compatibility have not been verified.

Before replacing the mTLS transport, confirm the exact Vercel SDK API and whether the already-provisioned sandbox can be addressed by that SDK. Do not assume a sandbox created through a separate management API is automatically retrievable through `Sandbox.get({ name })`.

## Implementation sequence

1. Add a provider interface and mock contract tests without changing the current runner.
2. Add the pinned `@vercel/sandbox` SDK dependency and SDK-specific implementation after verifying current API and lockfile behavior.
3. Add focused tests for lookup failure, identity mismatch, resume failure, Docker startup failure, digest mismatch, timeout, output cap, and success mapping.
4. Integrate as an explicit opt-in provider while keeping current mTLS provider available as rollback.
5. Add a dedicated readiness probe and run focused guest-runner tests.
6. Verify against the live named sandbox and complete signed dispatch -> execution -> persisted receipt -> independent verifier flow.
7. Only after all evidence passes, consider enabling execution through the existing authorization/operations process.

# Render-owned Docker execution provider contract

Status: architecture boundary and optional-provider design. This document does not enable guest execution or change production infrastructure.

## Production ownership

- Render remains the SOLVEX source of truth and control plane: intake, constraints, signed dispatch issuance, tenant-scoped queue/run persistence, authorization, independent verification, artifact persistence, and marketplace decisions.
- The production execution path remains SOLVEX-owned Docker Engine access through the existing dedicated mTLS boundary and hardened container policy.
- No Vercel, DigitalOcean, Kaggle, hosted activity runner, or other external execution provider is a required or permanent production dependency.
- Any future non-Render execution adapter is optional, isolated behind the same interface, and must not become a new authority for identity, authorization, release, payment, or marketplace eligibility. It requires explicit architecture approval before implementation or enablement.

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

The execution adapter must not move or weaken these checks.

## Render-owned Docker adapter boundary

The Docker transport is called only after dispatch and artifact checks. Its input is derived from verified claims and verified artifact bytes, never from caller-provided identity fields.

The provider returns the existing `SandboxResult` semantics: pass/fail, timeout, exit code, bounded output, OOM indication, memory limit, and error. The existing receipt builder and signer remain authoritative.

The mTLS Docker Engine boundary must preserve:
- dedicated client certificate identity and server verification;
- immutable digest-pinned image allowlist;
- non-root execution, read-only root filesystem, dropped capabilities, and no privileged mode;
- network isolation, bounded writable paths, CPU/memory/PID/time/output ceilings;
- lane-specific container naming and authorization, including separation between guest execution and Android artifact builds;
- fail-closed behavior for missing configuration, certificate mismatch/expiry, engine identity mismatch, or policy denial.

## Readiness and rollout gates

Readiness remains BLOCKED unless all are independently observed:

1. Dedicated Docker endpoint and mTLS certificates are configured and valid.
2. Docker Engine identity matches the configured expected identity.
3. The exact digest-pinned image is allowlisted and present.
4. A harmless probe runs under the same restrictions and returns the expected structured result.
5. Tenant-scoped artifact retrieval, dispatch replay rejection, receipt signature verification, persistence, and independent verifier integration tests pass.

A unit test or Docker smoke test alone is not proof of dispatch-to-receipt integration. Do not claim live guest execution until the signed dispatch -> isolated execution -> persisted receipt -> independent verifier path has been observed end to end.

## Explicitly prohibited until all gates pass

- Do not set `SOLVEX_GUEST_EXECUTION_ENABLED=true`.
- Do not remove the existing fail-closed readiness gate.
- Do not accept unsigned dispatches or provider-supplied tenant/role/authority fields.
- Do not authorize release, marketplace publication, or payments from a runner receipt alone.
- Do not create paid infrastructure, change production secrets, or migrate production databases as part of this design-only work.
- Do not claim production guest execution is connected or verified.

## Optional provider compatibility

A future provider may implement the same narrow execution interface only if the Render-owned control plane, database, signing keys, authorization policy, artifact store, and independent verifier remain authoritative. Such an adapter must be explicitly approved, independently threat-modeled, and proven against a pinned provider resource. It is not a production direction or dependency in this PR.

## Implementation sequence

1. Complete and review the current SOLVEX-owned Docker/mTLS guest runner.
2. Prove readiness, engine identity, image allowlisting, and harmless execution probe.
3. Prove signed dispatch -> tenant-scoped artifact retrieval -> execution -> signed receipt -> independent verification.
4. Preserve fail-closed behavior and leave marketplace/release authorization separate.
5. Consider an optional external adapter only after explicit approval and without replacing Render as source of truth.
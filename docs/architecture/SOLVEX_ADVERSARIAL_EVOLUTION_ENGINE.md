# SOLVEX Adversarial Evolution Engine (AEE)

## Purpose

AEE is a distinct assurance engine paired with, but not embedded inside, the Infinite Space Solution Engine. SOLVEX creates a verified business solution and its customer-specific JIT software. AEE challenges the resulting system through authorized adversarial tests, records weaknesses as repair requirements, verifies the repairs independently, and repeats.

The operating loop is:

1. **Inventory** the exact build, tenant boundary, services, interfaces, trust roots, and enabled capabilities.
2. **Threat-model** the inventoried system and select approved attack hypotheses.
3. **Attack** only a registered local fixture or disposable sandbox with explicit authorization, no customer data, disabled side effects, and hard resource budgets.
4. **Capture evidence** for every probe, including failures, timeouts, and tests not run.
5. **Create repair requirements** for every exploited, errored, or unexecuted control. Never turn an error into a pass.
6. **Repair** through a reviewed code change. AEE does not silently patch or deploy production.
7. **Independently retest** the same attack path against the repaired commit and relevant regressions.
8. **Repeat** until the defined attack corpus is resisted and the evidence is complete. New attack hypotheses restart the loop.

## Separation of duties

- SOLVEX solution generation is not the security verdict.
- AEE probe execution is not independent verification.
- The repair author must not be the sole verifier of the repair.
- A passing probe closes only its own finding and only when it is a retest of that finding against the repaired target.
- A green aggregate cannot override missing evidence, skipped tests, errors, or an incomplete corpus.

## Safety boundary

AEE has no production execution mode. It accepts only explicitly registered `LOCAL_FIXTURE` or `DISPOSABLE_SANDBOX` targets with a pinned commit, tenant, environment, authorization marker, no customer data, and side effects disabled. Probes are registered adapters, not arbitrary URLs or shell commands. Each run is bounded by probe-count, runtime, and evidence-size ceilings. Production credentials, customer datasets, destructive operations, uncontrolled network scanning, persistence, and automatic production deployment are out of scope.

Any future production assurance must use a separately approved, read-only or specifically scoped integration with human authorization and a documented rollback plan. It must not be enabled by changing a target flag.

## Finding lifecycle

`OPEN` → `REMEDIATION_REQUIRED` → `RETEST_REQUIRED` → `CLOSED`

A finding is never closed by a code commit, CI pass, or a different probe. Closure requires the same finding's attack hypothesis to be rerun against the repaired build and to produce a valid `RESISTED` receipt. `ERROR` and `NOT_RUN` are blocked states.

## Initial attack corpus

The first adapters should cover:

- Authentication and authorization boundary bypass.
- Tenant isolation and cross-tenant object reference manipulation.
- Enrollment and reflected/stored input injection.
- Replay and stale heartbeat acceptance.
- Rate-limit and bounded-resource exhaustion.
- Audit/evidence mutation, deletion, and hash-chain discontinuity.
- Signature, key-rotation, and verifier trust failures.
- Worker dispatch forgery, replay, and isolation escape.
- Proof-closure gaps, missing stage receipts, and simulated-success paths.

The current implementation provides bounded orchestration, target registration, finding lifecycle, evidence hashing, and a five-probe contract pack for enrollment injection, database least privilege, heartbeat replay, bounded Kinetic rate limiting, and independent-verifier stage receipts. Concrete harness bindings to the real disposable fixtures, persistent evidence ledger, independent verifier integration, scheduling, and reviewed repair-PR workflow remain subsequent build stages.


## Current implementation limits

The current TypeScript engine is an in-process orchestration contract, not a deployed security scanner or an authorization service. `authorized: true` is an operator-supplied assertion checked by the local registry; it is not a cryptographic authorization token or proof of control over the named environment. The current tests use mocked harnesses and prove lifecycle behavior only. They do not demonstrate that any live SOLVEX control resisted an attack. Target registration is in-memory, receipts are not durably persisted, and probe timeout cancellation depends on each harness honoring its `AbortSignal`. AEE must remain disabled for production and must not be described as independently verifying SOLVEX until signed authorization, isolated disposable-target binding, durable evidence, and independent verifier integration exist.

# Stage 4/5 lifecycle correction: job-bound JIT testing before independent verification

Status: implementation specification and handoff. This document does not claim that the production route, database, guest runner, or verifier has been changed or enabled.

Base inspected: Full-Build `main` at `99f684e780f584d37e1cc00dfa7cc73bab77458a`.

## Required customer lifecycle

1. Problem intake.
2. Paradox execution.
3. Solution/JIT candidate generation and immutable artifact persistence.
4. Customer-controlled pre-purchase test of that candidate in the isolated guest sandbox.
5. Independent verification of the exact artifact digest that was tested.
6. Separate human approval/release decision; only then may marketplace eligibility, purchase, publication, or delivery be considered.

Stage 4 success is a test result, not proof of correctness and not authorization. Stage 5 must bind to the Stage 4 artifact digest. Human approval remains a distinct later gate.

## Do not change

- Do not renumber, reorder, or weaken the internal 21-stage enterprise worker pipeline in `src/enterprise/solution-jobs.ts`. Its Stage 4/5 labels are internal engine stages, not the customer lifecycle.
- Do not move or weaken the existing customer evidence/release gate. The evidence endpoint may continue to require persisted artifacts, signed independent verifier attestation, all required stage receipts, and human acceptance for release-grade evidence.
- Do not enable guest execution, publication, payments, or delivery as part of this code change.
- Do not make catalog approval a prerequisite for testing a newly generated job candidate. Catalog approval is a later promotion/release concern.
- Do not accept tenant IDs, object keys, artifact digests, verifier claims, or dispatch tokens from the browser.
- Do not return source bytes or provide source-download access to the browser.

## Current blockers confirmed in source

1. `artifacts/api-server/src/routes/guest-preview.ts` accepts exactly `{ productId }` to create a session and resolves only an approved, active `guest_test_catalog_bindings` row. This prevents testing a new, unapproved solution-job candidate.
2. The run query joins the session to `guest_test_catalog_bindings` and an active storefront product, again requiring catalog approval.
3. The guest-preview route stores run receipts, but its success response is constructed without calling `persistRunReceipt`; confirm and fix durable success receipt persistence before returning success.
4. `POST /problems/:problemId/customer-trial` in `src/enterprise/http.ts` currently authorizes/creates a solution job and dispatches the 21-stage enterprise worker. It is not a guest sandbox execution endpoint and must not be relabeled as one.
5. The guest route derives a separate `guest:<uuid>` tenant from Neon Auth visitor identity. A job-owned artifact lives under the customer's enterprise tenant. The new design must explicitly and safely bind the guest session to one authorized customer job/artifact without changing the artifact's owner tenant or weakening RLS.
6. The existing guest runner dispatch contract binds tenant, session, run, product, source tenant, artifact digest and object key. Extend this contract in a backward-compatible, versioned way for solution-job candidates, or create a distinct typed job-candidate dispatch contract. Do not overload product IDs with job IDs.

## Required implementation

### A. Job candidate eligibility and grant

Create a server-side, tenant-scoped candidate-testing grant/association. It must bind:
- customer tenant ID;
- solution job UUID and problem UUID;
- immutable artifact record ID and SHA-256;
- artifact owner tenant and private object key;
- candidate artifact format and runtime-policy digest;
- authorized guest identity/session (or a cryptographically random, hashed, short-lived, one-time exchange grant);
- expiration, revocation, run limit, and audit timestamps.

Only create the association after the artifact is durably persisted and its digest is independently recomputed from the stored bytes. Do not require an approved storefront product/catalog binding. Enforce uniqueness/idempotency and tenant isolation. Use a SECURITY DEFINER or narrowly scoped service boundary only if required; document and test its privilege boundary. The browser must never choose the owner tenant, object key, or digest.

### B. Stage 4 session creation

Add a job-candidate session endpoint (or a strictly versioned request mode) that:
- authenticates the customer principal and checks ownership/membership of the problem/job;
- checks job is at the candidate-testing lifecycle state and artifact is present;
- derives every artifact field from the database;
- binds the guest visitor identity to the customer-authorized job grant;
- creates a short-lived, bounded session with a small run limit;
- returns session ID and lifecycle state only; no source, digest override, or dispatch credential;
- returns explicit `independentVerification: NOT_PERFORMED`, `purchaseAuthorized: false`, `releaseAuthorized: false`, `publicationAuthorized: false`, and `paymentsEnabled: false`.

Do not permit an arbitrary guest to test another tenant's job by guessing a UUID. Do not let a guest identity silently cross tenant boundaries without a verified one-time grant or authenticated customer binding.

### C. Stage 4 execution and durable receipts

Run requests must:
- accept only bounded JSON test input;
- validate active session, expiry, revocation, run limit, tenant/job/grant association;
- load the exact artifact by server-derived owner tenant/object key and verify SHA-256 before dispatch;
- require live runner health `EXECUTION_VERIFIED` and `executionProbe: PASS`;
- dispatch a signed, short-lived token bound to job ID, problem ID, artifact ID/digest, guest session, run ID, sandbox policy, issuer and audience;
- enforce one-time nonce/replay prevention and isolated runtime restrictions;
- persist both success and failure receipts before responding;
- include job ID, problem ID, artifact digest, runtime/policy digest, test outcome, bounded output, runner identity, timestamps, and explicit non-authorization flags;
- never expose artifact bytes or source to the browser.

A success response is forbidden if receipt persistence fails. The current route's success path must be audited because it constructs a receipt response but does not persist it via `persistRunReceipt`.

### D. Stage 5 independent verification

Independent verification must consume the exact artifact digest referenced by the successful/complete Stage 4 receipt. It must not verify a different regenerated artifact or a product catalog binding. The verifier must:
- retrieve the artifact/evidence through its independent read-only boundary;
- validate the customer test receipt signature/integrity and exact job/problem/artifact binding;
- run factual/profile checks and return a signed attestation;
- report `NOT_CONFIGURED` / `NOT_PERFORMED` and fail closed if signing or factual verification is unavailable.

A guest test pass does not count as independent verification. The verifier must not trust a success flag supplied by the browser or worker without authenticated evidence.

### E. Human approval and marketplace promotion

Keep a separate human decision after Stage 5. Marketplace product binding/promotion may be created only after the required independent signed attestation and explicit approval. No payment, publication, delivery, or source release is authorized by a Stage 4 test.

## Required tests (automated)

1. Newly generated job artifact can be session-bound for pre-verification testing without any storefront product or approved catalog binding.
2. No artifact / no persisted digest / mismatched digest => no session.
3. Wrong tenant, wrong job owner, guessed job UUID, expired/revoked grant, and replayed grant => denied.
4. Browser-supplied tenant ID, source tenant, artifact digest, object key, product binding, or dispatch token => rejected/ignored; server-derived values win.
5. Stage 4 runner unavailable or not execution-verified => blocked, no success receipt.
6. Guest input size/schema bounds, run count, session expiry, and isolation limits enforced.
7. Success and failure receipts both persist before response; persistence failure returns non-success.
8. Receipt is bound to exact job/problem/artifact SHA-256 and sandbox policy digest.
9. Stage 5 refuses absent, invalid, unsigned, stale, or mismatched Stage 4 receipt.
10. Stage 5 verifies only the exact Stage 4 artifact digest.
11. Stage 4 pass leaves independent verification NOT_PERFORMED and every purchase/release/publication/payment flag false.
12. Stage 5 pass alone still leaves human approval and release blocked.
13. Existing approved-product guest preview remains backward compatible, or is explicitly migrated with equivalent coverage.
14. Existing internal 21-stage order and evidence/release gates remain unchanged.

## CI and rollout

- Add focused route, database/RLS, dispatch-signature, and verifier tests.
- Run typecheck, relevant test suites, full CI, and build.
- Inspect generated SQL and privileges; apply migrations only through the approved migration workflow. Do not alter production rows or reset/replace the database.
- Deploy code with guest execution disabled first.
- Do not enable `SOLVEX_GUEST_EXECUTION_ENABLED` until the dedicated production runner is deployed, mTLS Docker Engine connectivity is verified, the exact immutable sandbox image digest is loaded, and the runner health check reports `EXECUTION_VERIFIED` / `PASS`.
- Do not enable Stage 5 attestation or marketplace release until a dedicated verifier signing key, factual verification profile, and Kinetic-trusted public key are configured and end-to-end signed verification passes.
- Record observed endpoint responses and CI run URLs. Distinguish code merged, deployed, configured, and production-tested.

## Completion definition

This task is complete only when a newly generated, not-yet-approved solution-job artifact can be tested by its authorized customer in the isolated guest sandbox; a durable receipt is produced and bound to its immutable digest; the independent verifier subsequently signs an assessment of that same digest; and the separate human approval/release gate remains enforced. A documentation-only change, a label swap, a passing health endpoint, or an approved-catalog preview does not satisfy completion.

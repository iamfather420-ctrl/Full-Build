# SOLVEX BDC Demonstration Script

**Audience:** Business Development Bank of Canada technical and business stakeholders
**Demonstration posture:** controlled technical demonstration, not a production certification
**Authoritative source:** Full-Build PR #237 branch at merge commit `c9aaa030` (PR #237 remains open/draft)
**Preview caveat:** Vercel produced a READY branch preview at `https://full-build-git-feat-solvex-enterpri-630dfd-solvex-b2b-solutions.vercel.app`, but Vercel Authentication protected health routes and exact source SHA was not independently confirmed.

## Opening statement

“SOLVEX is an enterprise technology platform for tenant-scoped problem intake, governed analysis, evidence generation, and future independently verified solution delivery. Today’s demonstration separates what is implemented and tested from what still requires isolated deployment or external credentials. Production execution, payments, publication, and customer-result release remain blocked until their evidence gates pass.”

## Demonstration sequence

### 1. Show the enterprise entry point and readiness state

**On screen:** Open the enterprise preview URL if it is available to the audience. Show `/api/enterprise/readyz` and `/api/enterprise/session` behavior, or show the corresponding route tests when the preview is protected or unavailable.

**What this proves:** The application has explicit readiness and authorization states. It does not silently claim that a missing database or worker is ready.

**Evidence:** `api/enterprise/_app.ts`, `src/enterprise/http.ts`, `src/enterprise/http.test.ts`, and the enterprise readiness test. The source returns `503`/blocked states when required configuration is absent.

**Disclosure:** The preview is branch-associated and READY, but its health routes are Vercel-auth protected; do not call it a verified current-HEAD runtime or worker/verifier deployment.

### 2. Demonstrate tenant-bound authorization

**On screen:** Show the authenticated-session tests or a configured isolated test session. Demonstrate an accepted server-verified principal, an unauthenticated request, a mismatched user/tenant claim, and a request attempting to put tenant authority in the body.

**What this proves:** Tenant and role authority comes from the verified server-side session and signed claims, not from caller-supplied JSON or headers.

**Evidence:** `resolveEnterprisePrincipal()` in `src/enterprise/http.ts`; `src/enterprise/http.test.ts`; 9 passing enterprise intake tests and the worker authority-body rejection tests.

**Disclosure:** This is local/process test evidence unless a live OIDC and disposable Neon target has been configured for the demonstration.

### 3. Submit a tenant-scoped business problem

**On screen:** Submit a bounded title, description, industry, and constraints object. Show the persisted/pending-review state when an isolated database is available. Also show the blocked response when the database credential is absent.

**What this proves:** Problem intake validates input, binds data to the authenticated tenant, and fails closed when persistence is not confirmed.

**Evidence:** `POST /api/enterprise/problems`, `validateEnterpriseProblem()`, migration `0005_enterprise_problem_intake.sql`, and enterprise persistence tests.

**Disclosure:** Do not call an in-memory or mock response “durable customer persistence.” State whether the result came from a live isolated database, a local test double, or a blocked preview.

### 4. Show explicit human review and queue creation

**On screen:** Record `ACCEPT_FOR_ANALYSIS` as an authorized reviewer, then create a solution job. Attempt the same actions with a non-reviewer or without the persisted review.

**What this proves:** Intake does not auto-start execution. Human review and queue creation are separate authorization steps.

**Evidence:** `POST /api/enterprise/problems/:problemId/review`, `POST /api/enterprise/problems/:problemId/solution-jobs`, `isEnterpriseSolutionReviewer()`, migrations `0005` and `0006`, and solution-job tests.

**Disclosure:** Queue creation is not proof that a worker ran or that a solution is verified.

### 5. Show the 21-stage analysis boundary

**On screen:** Show the stage registry and the local test that confirms exactly 21 ordered stages. If configured only for local tests, run the enterprise solution-job test suite and show the first blocked/non-passing stage behavior.

**What this proves:** The pipeline has a bounded, ordered stage model and stops recording after the first non-passing stage.

**Evidence:** `src/enterprise/pipeline.ts`, `src/enterprise/worker-executor.ts`, `src/enterprise/solution-jobs.ts`, and 29 passing solution-job tests plus 5 executor tests.

**Disclosure:** A local pipeline result is not an independently verified business solution and does not grant publication or deployment authority.

### 6. Show the separate worker process boundary

**On screen:** Run the child-process boundary test for `services/enterprise-worker.ts`. Show `/healthz` and `/execute` returning blocked when the dedicated identity, dispatch trust, control-plane credentials, or image profile are absent.

**What this proves:** A separate worker process exists in source and is not merely a function name. It has a fail-closed HTTP boundary and rejects body-supplied authority.

**Evidence:** `services/enterprise-worker.ts`, `services/enterprise-worker.test.ts`, `Dockerfile.enterprise-worker`, `src/enterprise/worker-boundary.ts`, and the worker boundary tests.

**Disclosure:** The web application is not yet wired to remote-dispatch through this service, the container has not been built/provenanced in this sandbox, and no worker service endpoint is deployed.

### 7. Show signed dispatch and replay controls

**On screen:** Run or inspect tests for a valid tenant/job-bound dispatch, forged token, altered token, wrong audience, expired token, unknown key, and replayed nonce.

**What this proves:** The dispatch protocol is designed to bind execution authority to signed claims and reject replay or identity mismatch.

**Evidence:** `src/enterprise/worker-boundary.test.ts`: 5 passing tests; `0007_enterprise_worker_dispatch_nonces.sql`.

**Disclosure:** These are protocol tests, not proof that a live database nonce store or independently deployed worker has completed a customer job.

### 8. Show independent verifier design and receipt constraints

**On screen:** Show the independent-verifier and verifier-execution tests for changed source bytes, altered evidence, missing or reordered stages, shared worker/verifier image, artifact retrieval failure, and invalid verifier attestations.

**What this proves:** The verifier code does not trust a worker aggregate, rejects tampered evidence, and keeps verifier identity separate in the protocol.

**Evidence:** `src/enterprise/independent-verifier.ts`, `src/enterprise/verifier-execution.ts`, `src/enterprise/verifier-boundary.ts`, migrations `0008` and `0009`, and the 7 + 6 + 6 verifier-related tests.

**Disclosure:** No independent verifier service/container is currently deployed or connected to the API. Do not show `INTEGRITY_VALID_REVIEW_REQUIRED` as equivalent to a live `VERIFIED` receipt.

### 9. Show artifact integrity controls

**On screen:** Run the artifact-store tests and identify the tenant-prefixed key, SHA-256 check, content-type/size limits, metadata binding, and failure on missing credentials or digest mismatch.

**What this proves:** The storage adapter has integrity and tenant-binding checks.

**Evidence:** `src/enterprise/artifact-store.ts`, `src/enterprise/artifact-persistence.ts`, and 4 passing artifact-store tests.

**Disclosure:** These tests do not prove a live object-storage upload/download. The live round trip, tamper, missing-object, cross-tenant, and outage cases remain required.

### 10. Explain formal verification honestly

**On screen:** Show the distinct source registries for the 120-item corpus, 46 system gates, and 54 Daisy nodes. Run `npm run test:45-gate-inventory` and show its result. Then show the fresh current-commit gate artifacts and their actual non-passing statuses: 43/45 sequence gates passed, one external-provider requirement, one failure, and GATE-46 `FAIL`. Show that the corrected 54-node test passes while DN-05/DN-11/DN-29 remain `FAIL_CLOSED` and DN-07 remains `PROVIDER_REQUIRED`.

**What this proves:** SOLVEX distinguishes formal components and preserves failure evidence rather than turning an aggregate count into a blanket readiness claim.

**Evidence:** `scripts/test_45_gate_inventory.ts`, `scripts/verify_46_closure_artifact.ts`, `src/nodes/all54Execution.test.ts`, `docs/audits/VERIFICATION_INVENTORY_AND_PRODUCTION_CLOSURE_2026-11-17.md`, and `docs/audits/DAISY_COMPLETE_MODEL_BRAIN_WIRING_AUDIT.md`.

**Disclosure:** 120 is the formal/paradox corpus count, not a proof of a 120-edge synapse graph. Node execution coverage is not the same as functional success; the current closure remains failed and production is blocked.

### 11. Show first-party Daisy fail-closed behavior

**On screen:** Show `LocalInferenceRuntime` configuration requirements and the response when the exact model file or executable engine is unavailable. If a future isolated environment has both verified assets, show the recorded model digest and real local inference result.

**What this proves:** The first-party strategy does not fabricate a successful model response and does not silently substitute an unauthorized provider.

**Evidence:** `src/inference/LocalInferenceRuntime.ts`, `src/inference/verifiedDaisyModel.ts`, and Daisy validation workflows.

**Disclosure:** This audit did not establish an active deployed model/engine or a current production inference run. Daisy training remains a separate roadmap item.

### 12. Close with governance and commercial boundaries

**On screen:** Show that payment/publication guards reject unverified solutions and that payment settings remain disabled. Present the readiness scorecard and the three recommended engineering actions.

**What this proves:** SOLVEX is designed to prevent unverified results from becoming marketplace or payment actions.

**Evidence:** `src/marketplace/MarketplaceEngine.ts`, `src/marketplace/OrderLifecycle.ts`, payment-disabled checks, and `PRODUCTION_READINESS_STATUS.md`.

**Disclosure:** SOLVEX is not being presented as a bank, CBDC issuer, regulated financial institution, certified security product, or production payment platform.

## Questions BDC may ask

**“Is the worker live?”**  No. The branch now contains and tests authenticated app-to-worker remote dispatch, but no independently deployed worker with live identity, credentials, or end-to-end customer job has been proven.

**“Can a customer submit a real problem?”**  The API and tenant-bound persistence path are implemented. A real isolated customer journey requires configured OIDC and disposable database credentials; the current sandbox intentionally has neither.

**“Are the 120 proofs complete?”**  The repository contains the 88 DFRL + 32 DH formal architecture and related verifiers. Current-HEAD closure is not green: fresh evidence records GATE-46 `FAIL`, with external-provider and local pre-production blockers. The corrected 54-node suite passes while preserving distinct provider-required and fail-closed outcomes.

**“Is Daisy an operating AI service?”**  The first-party runtime contract is implemented and fails closed without verified local model assets and an executable engine. This audit does not establish an active deployed Daisy model service.

**“Is the preview the current build?”**  It is a READY branch preview associated with the pushed branch, but exact source SHA and runtime health were not independently confirmed because Vercel Authentication protected the health routes. Treat it as a preview, not verified release evidence.

**“Can BDC fund or use it in production now?”**  Not on this evidence. Production execution remains blocked until the worker/verifier lifecycle, durable storage, current formal evidence, isolated deployment, restricted roles, recovery, and operational controls are independently verified.

## Demonstration stop conditions

Stop the demonstration and label the capability blocked if the preview is unavailable, the database is not confirmed durable, an identity is supplied by the request body, a worker or verifier cannot prove its configured identity, artifact bytes do not match their stored digest, a receipt is expired/replayed/forged, or a payment/publication path appears to bypass verification.

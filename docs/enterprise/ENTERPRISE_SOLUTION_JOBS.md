# Enterprise solution-job boundary

## Customer-controlled sandbox testing

- A verified tenant submitter may start a controlled sandbox test directly from their own problem submission. OWNER and ADMIN principals may also start a test for tenant submissions.
- A problem review is optional advisory feedback. `ACCEPT_FOR_ANALYSIS`, `RETURN_FOR_REVISION`, and `REJECT` review records do not grant or revoke the submitter's ability to request a sandbox test.
- Creating a sandbox job does not execute production actions, authorize a purchase, publish a solution, deliver software, or deploy anything.
- One sandbox job per tenant/problem is enforced by a database uniqueness constraint. Repeated requests return the existing job rather than creating duplicates.
- New jobs use `creation_mode = CUSTOMER_SELF_SERVICE_SANDBOX` and a nullable `authorization_review_id`. Legacy reviewed jobs retain their original review link and are identified as `LEGACY_REVIEWED_SANDBOX`.
- Every new job is initialized with all 21 pipeline stage records in `NOT_STARTED`. If the isolated worker is unavailable, the job remains `QUEUED`; the API returns a generic worker-not-ready state without exposing internal secrets.
- A fully passed 21-stage run moves to `REVIEW_REQUIRED`. An OWNER/ADMIN may then make a separate final decision (`ACCEPT_FOR_CUSTOMER_REVIEW` or `REJECT`). Acceptance grants no marketplace, purchase, publication, deployment, or production execution authority.

## Security boundary

- Migration `0012_customer_self_service_sandbox_jobs.sql` makes the legacy review link nullable and adds immutable `creation_mode` provenance. It does not weaken tenant RLS or grant runtime UPDATE on either provenance column.
- Every repository statement establishes transaction-local `app.tenant_id` and also filters by the verified tenant. Customer self-service authorization is checked against the server-verified user ID and the submission's `submitted_by` value.
- Migration `0006_enterprise_solution_jobs.sql` retains forced RLS on reviews, jobs, and stage evidence. Runtime grants remain least-privilege: job creation uses INSERT; lifecycle and evidence updates remain column-scoped. No DELETE/TRUNCATE grant is added.
- Stage evidence is bounded, source-hash-bound, tied to the worker ID, and must be supplied as already-redacted customer evidence. Raw source and internal reasoning are not stored in customer evidence JSON.
- Public HTTP routes do not expose worker-start or stage-receipt mutation. The internal worker boundary still requires a separately authenticated worker identity and digest-pinned worker profile.

## Explicitly not connected

The enterprise worker does not call `src/solutions/SolutionPipeline.ts`. That legacy runner writes proofs under `TENANT_SOVEREIGN_ROOT` and touches marketplace state. Oracle attestation and marketplace publication stay BLOCKED. A queued or scored job is not a sale, purchase, or deployment.

## Status semantics

- `RECEIVED`: tenant-scoped submission persisted; no approval or execution implied.
- `IN_REVIEW`: optional advisory review is recorded; sandbox testing remains submitter-controlled.
- `QUEUED`: customer requested a sandbox job; no worker execution is implied.
- `RUNNING`: set only by the internal worker-side transition after a separately authenticated worker identity supplies the required isolation and side-effect-disabled evidence.
- `BLOCKED` / `FAILED`: actual stage receipt indicates the corresponding result.
- `REVIEW_REQUIRED`: all 21 stage receipts are actually `PASSED`; final human review is still required.
- `HUMAN_REVIEW_ACCEPTED`: an OWNER/ADMIN accepted the evidence for customer review only; no downstream execution or publication authority is granted.
- `HUMAN_REVIEW_REJECTED`: an OWNER/ADMIN rejected the candidate after the sandbox run.

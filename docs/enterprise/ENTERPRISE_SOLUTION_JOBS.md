# Enterprise solution-job boundary

## Implemented in this change
- Human review decisions are persisted in tenant-scoped `problem_reviews` rows. Only verified `OWNER` and `ADMIN` principals can accept a problem for analysis.
- An accepted problem is moved to `QUEUED`; a solution job can be created only when an `ACCEPT_FOR_ANALYSIS` review exists for the same tenant and problem.
- One job per tenant/problem is enforced by a database uniqueness constraint.
- Every job is initialized with all 21 pipeline stage records in `NOT_STARTED`. The API exposes tenant-scoped job and stage state.
- Worker-side functions require a digest-pinned worker image, explicit tenant-isolation and side-effect-disabled assertions, and persist bounded, source-hash-bound stage receipts. A stage receipt can be recorded only once.
- A fully passed 21-stage run moves to `REVIEW_REQUIRED`. An OWNER/ADMIN must make a separate final decision (`ACCEPT_FOR_CUSTOMER_REVIEW` or `REJECT`); acceptance records `HUMAN_REVIEW_ACCEPTED` but grants no marketplace, purchase, deployment, or execution authority.

## Security boundary
- Migration `0006_enterprise_solution_jobs.sql` adds forced RLS to reviews, jobs, and stage evidence. Every repository statement establishes transaction-local `app.tenant_id` and also filters by the verified tenant.
- Runtime grants are least-privilege: problem and solution review events are SELECT/INSERT; jobs and stage evidence are SELECT/INSERT plus column-scoped UPDATE only for lifecycle/evidence fields; problem intake receives column-level UPDATE on `status` and `updated_at` only. No DELETE/TRUNCATE grant is added.
- Stage evidence is bounded, source-hash-bound, tied to the worker ID, and must be supplied as already-redacted customer evidence. Validation rejects sensitive field names, bearer credentials, and email addresses. Raw source and internal reasoning are not stored in the customer evidence JSON.
- Public HTTP routes do not expose worker-start or stage-receipt mutation. Those functions are internal worker-side interfaces pending a separately authenticated worker identity and dispatch service. The internal stage-receipt method checks the worker ID recorded at job start.

## Explicitly not connected
The legacy `src/solutions/SolutionPipeline.ts` is not safe to invoke for enterprise tenants yet. It writes proof records under the hard-coded `TENANT_SOVEREIGN_ROOT`, mutates global durable/SQLite state, uses singleton marketplace state, and its stage 21 probes marketplace publication. Connecting it directly would violate tenant isolation and side-effect separation.

Therefore this change implements the tenant-scoped authorization queue and evidence persistence boundary, but it deliberately does **not** dispatch jobs to that legacy pipeline. A production worker remains `NOT_CONNECTED` until the pipeline accepts an explicit tenant context, uses only tenant-scoped repositories, and disables marketplace/ledger/checkpoint side effects unless separately authorized.

## Status semantics
- `QUEUED`: explicit human approval exists; no worker execution is implied.
- `RUNNING`: set only by the internal worker-side transition after a separately authenticated worker identity supplies a digest-pinned worker profile and tenant-isolation/side-effect-disabled evidence.
- `BLOCKED` / `FAILED`: actual stage receipt indicates the corresponding result.
- `REVIEW_REQUIRED`: all 21 stage receipts are actually `PASSED`; final human review is still required.
- `HUMAN_REVIEW_ACCEPTED`: an OWNER/ADMIN accepted the evidence for customer review only; no downstream execution or publication authority is granted.
- `HUMAN_REVIEW_REJECTED`: an OWNER/ADMIN rejected the candidate.

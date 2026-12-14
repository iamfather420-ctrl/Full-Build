# Customer-owned pre-verification guest testing — implementation handoff

Branch: `feat/customer-job-bound-guest-grants`
Base: current `main` at branch creation.

## Purpose

Replace the current marketplace-product-only guest preview authorization with a narrowly scoped, customer-authorized grant for testing the exact JIT artifact belonging to one tenant-owned solution job. This is a pre-verification test capability only. It must not authorize factual verification, approval, purchase, publication, delivery, or release.

## Confirmed source facts from current main

- `artifacts/api-server/src/routes/guest-preview.ts` currently accepts only `{ productId }` for session creation.
- It calls `guestVisitor()`, which obtains a separate `guest:<uuid>` tenant identity through `register_guest_visitor`.
- Session creation resolves `approvedCatalogBinding()`, joining `guest_test_catalog_bindings` to active `storefront.products`, and requires `approval_status = 'approved'`.
- Run execution resolves the same catalog binding again and fetches the artifact from private object storage.
- `persistRunReceipt()` updates a run under the guest tenant RLS context.
- The existing migration `0012_guest_pre_purchase_isolation.sql` creates guest sessions/runs with forced RLS and a composite tenant/session foreign key. It grants the existing enterprise runtime limited session/run privileges.
- `solution_job_artifacts` stores tenant, solution_job_id, object_key, storage_profile, artifact_sha256, content_type, size_bytes, and created_by. The enterprise source artifact is bound to `solution_jobs.source_sha256`.
- `getEnterpriseSourceArtifactForVerifier()` reads the tenant/job artifact, recomputes its digest, and requires all 21 ordered stage receipts to be PASSED. That is the existing Stage 5 integrity/evidence boundary and must not be weakened.

## Required implementation

### A. Explicit grant model

Add an additive migration for a customer-authorized guest-test grant. Before writing the migration, inspect the exact current definitions, keys, indexes, RLS policies, grants, and migration ordering for:
- `solution_jobs`
- `solution_job_artifacts`
- `problem_submissions`
- `guest_test_sessions`
- `guest_test_runs`

The grant must bind:
- grant UUID;
- tenant ID;
- solution job ID;
- artifact row ID where schema permits a safe composite FK;
- immutable artifact SHA-256;
- exact private object key and storage profile;
- runtime policy digest and artifact format;
- customer principal who authorized testing;
- created/expiry timestamps;
- revocation timestamp/reason;
- max runs and consumed runs;
- status and audit metadata.

Use a composite tenant/job/artifact relationship wherever the existing schema supports it. Do not add a privileged cross-tenant lookup or use a superuser/BYPASSRLS role. The grant must be created only by an authenticated, tenant-verified principal who owns/submitted the problem or has the explicitly authorized tenant role. Never accept tenant ID, artifact digest, object key, or storage profile from the browser as authority; derive them server-side from the verified principal and persisted job/artifact records.

### B. Session creation

Change the session API contract to accept a job/grant reference rather than a marketplace product ID. Keep any legacy product preview path separate and backward-compatible only if it remains secure.

Resolve the grant under the authenticated customer tenant context. Create the guest session with an explicit, server-verifiable link to the grant and exact job/artifact digest. The guest visitor identity must not itself become authority to read the customer tenant's data.

Use a narrowly scoped server-side grant redemption operation or equivalent audited authorization mechanism to exchange the customer-authorized grant for a short-lived guest session. The exchange must not expose general cross-tenant read privileges.

### C. Run execution

On every run:
- validate session, grant, tenant binding, expiry, revocation, and run count;
- validate exact artifact digest and policy;
- atomically reserve a run to prevent concurrent overrun;
- fetch only the exact object key under the grant;
- use the pinned sandbox image and authenticated runner dispatch;
- persist both success and failure receipts before returning;
- include tenant/job/grant/session/run IDs, artifact digest, runtime policy digest, image digest, outcome, timestamps, and runner receipt identity;
- redact secrets, source bytes, and sensitive customer inputs from customer-visible receipts.

Do not permit browser-supplied object keys, artifact bytes, policy hashes, or digests to select executable content.

### D. Stage 5 relationship

The Stage 4 receipt must identify the immutable artifact digest tested. Stage 5 must verify that same digest and the persisted Stage 4 receipt. Keep integrity assessment distinct from signed factual attestation and human approval. Existing 21-stage requirements remain unchanged unless an explicitly reviewed architecture change demonstrates otherwise.

### E. Tests required

Add migration and integration coverage for:
- authenticated owner can create a grant for their own eligible job;
- another tenant cannot discover, create, redeem, or use the grant;
- customer cannot grant an artifact belonging to another job;
- browser-supplied digest/object key is ignored or rejected;
- expiry and revocation block session creation and every run;
- run count is atomic under concurrency;
- artifact digest mismatch blocks before dispatch;
- runner not execution-verified blocks before dispatch;
- success and failure receipts are persisted before response;
- Stage 5 accepts only the exact Stage 4 digest and persisted receipt;
- Stage 4 success never authorizes approval, payment, publication, or release.

## Critical architecture constraints

- Do not change the internal 21-stage pipeline order.
- Do not require marketplace approval for customer-owned Stage 4 testing.
- Do not bypass tenant RLS or grant a role BYPASSRLS.
- Do not repurpose the enterprise worker as a guest runner.
- Do not enable `SOLVEX_GUEST_EXECUTION_ENABLED` until the separate runner reports `readiness: EXECUTION_VERIFIED` and `executionProbe: PASS`.
- Do not apply migrations to production from this branch.
- Do not set production secrets, trigger deployment, or enable execution as part of repository work.
- Preserve fail-closed publication, payment, approval, and release gates.

## Completion criteria

This branch is not complete until the implementation (not just this handoff) is committed, tested, reviewed, and opened as a PR. Production completion additionally requires the separately provisioned mTLS Docker engine, dedicated runner service, pinned image pull/inspection, service-specific secrets, production migration approval, and live Stage 4/5 evidence.

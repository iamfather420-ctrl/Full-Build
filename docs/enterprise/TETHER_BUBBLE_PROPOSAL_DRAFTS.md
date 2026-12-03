# Tenant-scoped Tether-Bubble proposal drafts

## Purpose

The enterprise problem workflow can generate a deterministic proposal draft from a human-reviewed, queued problem using the existing Tether-Bubble heuristic kernel originally maintained in Solvexb2b/bdc-project.

The kernel is reused as a pure function. The legacy Kinetic Resolver, global database writes, automatic ledger commits, marketplace actions, and random-score verification endpoint are not called.

## API

After a problem has been submitted, explicitly reviewed with ACCEPT_FOR_ANALYSIS, and placed in a solution job:

- POST /api/enterprise/solution-jobs/:jobId/proposal — OWNER/ADMIN only; generates the draft once and persists it for the verified tenant.
- GET /api/enterprise/solution-jobs/:jobId/proposal — any authenticated member of that tenant can retrieve the saved draft.

The endpoint uses the authenticated OIDC tenant principal. Tenant identity is never accepted from the request body or query string.

## Output contract

The generated record is marked:

- status: DRAFT_UNVERIFIED
- evidence_status: HYPOTHESIS_ONLY
- independent_verification: NOT_PERFORMED
- customer_release: NOT_AUTHORIZED
- publication_authorization: NOT_GRANTED
- payments_enabled: false

The proposal includes the selected historical keys, a reworded synthesis directive, a deterministic input digest, a proposal digest, and required human/technical validation steps. The kernel's heuristic confidence value is deliberately omitted and is not treated as evidence.

## Persistence and isolation

Migration 0011_enterprise_solution_proposals.sql adds an append-only table with a tenant/job foreign key, forced row-level security, and a policy bound to the transaction-local app.tenant_id. The application runtime receives SELECT and INSERT only. The worker and verifier roles receive no access to this draft table.

The migration and signed two-tenant isolation script include the new table. Apply the migration only to the intended disposable target first, verify both tenants can see only their own proposal, and then follow the separately authorized production migration process.

## What this does not mean

A generated draft is not a completed engineering implementation, independent verification, customer acceptance, production release, marketplace publication, or payment authorization. The existing 21-stage worker/verifier lifecycle remains a separate gate. This path provides a useful, tenant-scoped first response without pretending the remaining gates have passed.

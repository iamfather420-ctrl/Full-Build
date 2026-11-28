# Enterprise tenant intake — implementation status

## Implemented in this branch
- Additive migration `0005_enterprise_problem_intake.sql` creates `solvex_enterprise.problem_submissions`.
- Table has forced row-level security and a tenant policy based on transaction-local `app.tenant_id`.
- Runtime repository uses only `SOLVEX_ENTERPRISE_DATABASE_URL`; it does not fall back to a broad application credential.
- Authenticated `POST /api/enterprise/problems` validates bounded input and returns `201 PERSISTED_PENDING_REVIEW` only after Neon returns the inserted row.
- Authenticated `GET /api/enterprise/problems` returns records within the verified tenant context.
- Submission does not invoke the solution pipeline, create offers, publish marketplace items, or authorize node execution.

## Required deployment provisioning — not done
1. Apply migration 0005 through the approved Neon migration workflow after reviewing target branch and backup.
2. Create a dedicated `solvex_enterprise_runtime` role that is not owner, superuser, or RLS-bypass. Grant schema USAGE and only SELECT/INSERT on the intake table.
3. Configure `SOLVEX_ENTERPRISE_DATABASE_URL` in a separate enterprise service's secret manager. Never put it in Git, client code, or logs.
4. Run two-tenant RLS integration tests using the actual runtime role, including cross-tenant read and insert attempts.
5. Test database restart readback and missing credential behavior.
6. Deploy only after the dedicated enterprise runtime is identified. Do not repurpose Daisy staging.

## Explicitly not connected
- SolutionPipeline worker orchestration and digest-pinned sandbox execution.
- Proof bundle persistence, Crystal Clear Box evidence projection API.
- Marketplace offers, orders, payments, license entitlements, and per-node provisioning.
- AGATE verifier HTTP integration.

## Status semantics
A `201 PERSISTED_PENDING_REVIEW` is only a durable intake receipt. It is not acceptance of a solution, successful verification, a purchase, or deployment. Missing credentials, schema, permissions, or database availability fail closed with `503`.

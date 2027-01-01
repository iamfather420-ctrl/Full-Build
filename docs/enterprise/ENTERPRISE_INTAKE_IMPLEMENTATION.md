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
6. Deploy the enterprise service (`server-enterprise.ts` or the enterprise image). Do not attach a public domain until `/api/enterprise/readyz` is ready on that service.

## Explicitly not connected
- Marketplace offers, orders, and payments.
- External oracle attestation.

## Status semantics
A `201 PERSISTED_PENDING_REVIEW` is only a durable intake receipt. It is not acceptance of a solution, a purchase, or a deployment. Missing credentials, schema, permissions, or database availability fail closed with `503`.



## Structured 17-section engineering intake

The enterprise intake contract now accepts a versioned, structured engineering specification containing exactly these 17 required sections: business problem title, industry, complete problem description, operating environment, required system capabilities, required inputs/data sources, processing/decision logic, integration/interface requirements, security/privacy/authorization, functional requirements, nonfunctional requirements, constraints/prohibited behaviors, failure handling/recovery, required outputs/deliverables, verification/acceptance criteria, production deployment requirements, and final end result.

The terminal parses the single complete problem submission into those fields, validates that every section is present, and sends the structured object with the intake. The backend validates the object again, checks title/industry consistency, and persists it in `problem_submissions.engineering_spec`. The worker includes the complete structured specification in the source-artifact digest and passes it to Kinetic so the reasoning input and generated solution remain bound to the same 17-section source.

Migration `0039_enterprise_17_section_engineering_spec.sql` is additive. Existing rows remain readable with a null specification for backward compatibility. Production readiness remains blocked until the migration is applied and the intake/worker readiness probes confirm the new column. This change does not authorize customer-system execution, independent factual verification, or marketplace publication.

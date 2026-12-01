-- Enforce the minimum DML surface for the enterprise application runtime.
-- Apply after 0005-0008. This migration is additive to schema/data and does not
-- create roles, grant production credentials, or enable any worker execution.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must be provisioned before migration 0009';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_runtime'
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must be LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_auth_members m
      JOIN pg_roles member_role ON member_role.oid = m.member
     WHERE member_role.rolname = 'solvex_enterprise_runtime'
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must not inherit privileges through role membership';
  END IF;
END $$;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA solvex_enterprise
  FROM solvex_enterprise_runtime;

GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;

-- Intake: runtime may create/read submissions and change only review status metadata.
GRANT SELECT, INSERT ON solvex_enterprise.problem_submissions
  TO solvex_enterprise_runtime;
GRANT UPDATE (status, updated_at) ON solvex_enterprise.problem_submissions
  TO solvex_enterprise_runtime;

-- Human review records are append-only for the runtime role.
GRANT SELECT, INSERT ON solvex_enterprise.problem_reviews
  TO solvex_enterprise_runtime;

-- Job orchestration: identity, tenant, authorization and creation fields remain immutable.
GRANT SELECT, INSERT ON solvex_enterprise.solution_jobs
  TO solvex_enterprise_runtime;
GRANT UPDATE (status, worker_id, worker_profile, source_sha256, started_at, finished_at)
  ON solvex_enterprise.solution_jobs TO solvex_enterprise_runtime;

-- Job reviews are append-only for the runtime role.
GRANT SELECT, INSERT ON solvex_enterprise.solution_job_reviews
  TO solvex_enterprise_runtime;

-- Stage receipts may be recorded and advanced, but their identity and tenant binding
-- cannot be changed by the runtime role.
GRANT SELECT, INSERT ON solvex_enterprise.solution_job_stage_evidence
  TO solvex_enterprise_runtime;
GRANT UPDATE (status, duration_ms, source_sha256, customer_evidence, reason, recorded_at)
  ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_runtime;

-- Artifacts are append-only; verifier attestations are read-only to runtime.
GRANT SELECT, INSERT ON solvex_enterprise.solution_job_artifacts
  TO solvex_enterprise_runtime;
GRANT SELECT ON solvex_enterprise.solution_job_verifications
  TO solvex_enterprise_runtime;

-- Worker and verifier replay nonces are private to their respective service roles.
-- The runtime role intentionally receives no access to either nonce table.

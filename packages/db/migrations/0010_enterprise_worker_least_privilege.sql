-- Dedicated least-privilege data-plane grants for the isolated scoring worker.
-- Apply only after migrations 0005-0009 and after the worker login has been
-- provisioned on the intended disposable enterprise branch.
-- This migration does not create credentials, alter RLS policies, or activate
-- the worker service.

DO $$
DECLARE
  grant_row RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    RAISE EXCEPTION 'solvex_enterprise_worker must be provisioned before migration 0010';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_worker'
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_worker must be LOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE, and NOCREATEDB';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_auth_members m
      JOIN pg_roles member_role ON member_role.oid = m.member
     WHERE member_role.rolname = 'solvex_enterprise_worker'
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_worker must not inherit privileges through role membership';
  END IF;
END $$;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA solvex_enterprise
  FROM solvex_enterprise_worker;

DO $$
DECLARE
  grant_row RECORD;
BEGIN
  FOR grant_row IN
    SELECT table_name, column_name
      FROM information_schema.column_privileges
     WHERE grantee = 'solvex_enterprise_worker'
       AND table_schema = 'solvex_enterprise'
       AND privilege_type = 'UPDATE'
  LOOP
    EXECUTE format(
      'REVOKE UPDATE (%I) ON TABLE %I.%I FROM %I',
      grant_row.column_name,
      'solvex_enterprise',
      grant_row.table_name,
      'solvex_enterprise_worker'
    );
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_worker;

-- Worker may read only the work item and job/stage state it must score.
GRANT SELECT ON solvex_enterprise.problem_submissions TO solvex_enterprise_worker;
GRANT SELECT ON solvex_enterprise.solution_jobs TO solvex_enterprise_worker;
GRANT SELECT ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_worker;

-- Worker may advance only execution-state columns; tenant, IDs, source binding,
-- stage identity and all authorization fields remain immutable to this role.
GRANT UPDATE (status, worker_id, worker_profile, source_sha256, started_at, finished_at)
  ON solvex_enterprise.solution_jobs TO solvex_enterprise_worker;
GRANT UPDATE (status, duration_ms, source_sha256, customer_evidence, reason, recorded_at)
  ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_worker;

-- Replay nonce consumption is isolated to the worker control-plane table.
GRANT SELECT, INSERT ON solvex_enterprise.worker_dispatch_nonces
  TO solvex_enterprise_worker;

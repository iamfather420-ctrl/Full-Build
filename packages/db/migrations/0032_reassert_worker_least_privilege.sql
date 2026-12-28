-- Reassert the guest/enterprise worker's complete least-privilege contract.
-- Later additive migrations may introduce tables after the original worker revoke.
-- Clear table and column grants, then restore only the worker's required surface.
BEGIN;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA solvex_enterprise
  FROM solvex_enterprise_worker;

DO $revoke_column_privileges$
DECLARE
  grant_row RECORD;
BEGIN
  FOR grant_row IN
    SELECT table_name, column_name, privilege_type
      FROM information_schema.column_privileges
     WHERE grantee = 'solvex_enterprise_worker'
       AND table_schema = 'solvex_enterprise'
  LOOP
    EXECUTE format(
      'REVOKE %s (%I) ON TABLE %I.%I FROM %I',
      grant_row.privilege_type,
      grant_row.column_name,
      'solvex_enterprise',
      grant_row.table_name,
      'solvex_enterprise_worker'
    );
  END LOOP;
END
$revoke_column_privileges$;

GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_worker;

GRANT SELECT ON TABLE
  solvex_enterprise.problem_submissions,
  solvex_enterprise.solution_jobs,
  solvex_enterprise.solution_job_stage_evidence,
  solvex_enterprise.guest_test_sessions,
  solvex_enterprise.guest_test_runs,
  solvex_enterprise.problem_attachments,
  solvex_enterprise.problem_supporting_documents,
  solvex_enterprise.solution_job_jit_candidates,
  solvex_enterprise.mmti_track_jobs
TO solvex_enterprise_worker;

GRANT SELECT, INSERT ON TABLE
  solvex_enterprise.worker_dispatch_nonces
TO solvex_enterprise_worker;

GRANT UPDATE (status, worker_id, worker_profile, source_sha256, started_at, finished_at)
  ON solvex_enterprise.solution_jobs TO solvex_enterprise_worker;
GRANT UPDATE (status, duration_ms, source_sha256, customer_evidence, reason, recorded_at)
  ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_worker;
GRANT UPDATE (status, started_at, finished_at, receipt, dispatch_nonce_sha256)
  ON solvex_enterprise.guest_test_runs TO solvex_enterprise_worker;
GRANT UPDATE (status, attempt_count, available_at, lease_owner, lease_expires_at,
              last_error_code, updated_at, finished_at, result, payload)
  ON solvex_enterprise.mmti_track_jobs TO solvex_enterprise_worker;

COMMIT;

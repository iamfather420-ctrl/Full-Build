-- Tighten guest runner table privileges to the exact operations required.
-- This is intentionally separate so it also repairs environments where broad
-- default grants existed before the guest tables were introduced.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname IN ('solvex_enterprise_runtime','solvex_enterprise_worker')
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'Guest database roles must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;
END
$$;

REVOKE ALL PRIVILEGES ON TABLE
  solvex_enterprise.guest_test_sessions,
  solvex_enterprise.guest_test_runs
FROM solvex_enterprise_runtime, solvex_enterprise_worker;

REVOKE INSERT (
  id, tenant_id, product_id, artifact_sha256, token_hash, status,
  max_runs, runs_used, created_at, expires_at, revoked_at, metadata
), UPDATE (
  id, tenant_id, product_id, artifact_sha256, token_hash, status,
  max_runs, runs_used, created_at, expires_at, revoked_at, metadata
) ON solvex_enterprise.guest_test_sessions
FROM solvex_enterprise_runtime, solvex_enterprise_worker;

REVOKE INSERT (
  id, tenant_id, session_id, product_id, artifact_sha256, status,
  created_at, started_at, finished_at, receipt, dispatch_nonce_sha256
), UPDATE (
  id, tenant_id, session_id, product_id, artifact_sha256, status,
  created_at, started_at, finished_at, receipt, dispatch_nonce_sha256
) ON solvex_enterprise.guest_test_runs
FROM solvex_enterprise_runtime, solvex_enterprise_worker;

GRANT SELECT, INSERT ON solvex_enterprise.guest_test_sessions TO solvex_enterprise_runtime;
GRANT UPDATE (status, runs_used, revoked_at)
  ON solvex_enterprise.guest_test_sessions TO solvex_enterprise_runtime;

GRANT SELECT, INSERT ON solvex_enterprise.guest_test_runs TO solvex_enterprise_runtime;
GRANT UPDATE (status, started_at, finished_at, receipt)
  ON solvex_enterprise.guest_test_runs TO solvex_enterprise_runtime;

GRANT SELECT ON solvex_enterprise.guest_test_sessions TO solvex_enterprise_worker;
GRANT SELECT ON solvex_enterprise.guest_test_runs TO solvex_enterprise_worker;
GRANT UPDATE (status, started_at, finished_at, receipt, dispatch_nonce_sha256)
  ON solvex_enterprise.guest_test_runs TO solvex_enterprise_worker;

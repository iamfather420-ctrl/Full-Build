-- Repair legacy default ACL leakage on the private intake attachment table.
-- The original table migration may already be applied; keep this as a new,
-- idempotent migration so production receives the ACL correction exactly once.
DO $acl$
DECLARE
  role_name TEXT;
BEGIN
  IF to_regclass('solvex_enterprise.problem_attachments') IS NULL THEN
    RAISE EXCEPTION 'problem_attachments must exist before its ACL can be repaired';
  END IF;

  FOREACH role_name IN ARRAY ARRAY[
    'solvex_enterprise_runtime',
    'solvex_enterprise_worker',
    'solvex_enterprise_verifier',
    'solvex_enterprise_dispatch_control',
    'solvex_enterprise_verifier_control'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON solvex_enterprise.problem_attachments FROM %I',
        role_name
      );
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT SELECT, INSERT ON solvex_enterprise.problem_attachments TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    GRANT SELECT ON solvex_enterprise.problem_attachments TO solvex_enterprise_worker;
  END IF;
END $acl$;

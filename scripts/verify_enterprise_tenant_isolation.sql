-- Disposable enterprise RLS proof.
-- Requires migrations 0005 and 0006 and a non-owner, non-bypass role
-- solvex_enterprise_runtime. Fixture rows are removed before commit.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  unsafe boolean;
BEGIN
  SELECT rolsuper OR rolbypassrls INTO unsafe
    FROM pg_roles
   WHERE rolname = 'solvex_enterprise_runtime';
  IF unsafe IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime is missing or bypasses RLS';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'solvex_enterprise'
       AND c.relname = 'problem_submissions'
       AND c.relrowsecurity
       AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise.problem_submissions is missing forced RLS';
  END IF;
END $$;

SET LOCAL ROLE solvex_enterprise_runtime;
SELECT set_config('app.tenant_id', 'ent-test-tenant-a', true);

INSERT INTO solvex_enterprise.problem_submissions
  (id, tenant_id, submitted_by, title, description, industry, constraints, status)
VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'ent-test-tenant-a', 'user-a',
   'Tenant A intake', repeat('A', 20), 'logistics', '[]'::jsonb, 'RECEIVED');

SELECT set_config('app.tenant_id', 'ent-test-tenant-b', true);
INSERT INTO solvex_enterprise.problem_submissions
  (id, tenant_id, submitted_by, title, description, industry, constraints, status)
VALUES
  ('00000000-0000-4000-8000-0000000000b1', 'ent-test-tenant-b', 'user-b',
   'Tenant B intake', repeat('B', 20), 'logistics', '[]'::jsonb, 'RECEIVED');

SELECT set_config('app.tenant_id', 'ent-test-tenant-a', true);

DO $$
DECLARE
  visible integer;
BEGIN
  SELECT count(*) INTO visible FROM solvex_enterprise.problem_submissions;
  IF visible <> 1 THEN
    RAISE EXCEPTION 'tenant A saw % enterprise rows', visible;
  END IF;
  BEGIN
    INSERT INTO solvex_enterprise.problem_submissions
      (id, tenant_id, submitted_by, title, description, industry, constraints, status)
    VALUES
      ('00000000-0000-4000-8000-0000000000c1', 'ent-test-tenant-b', 'user-a',
       'Cross tenant write', repeat('C', 20), 'logistics', '[]'::jsonb, 'RECEIVED');
    RAISE EXCEPTION 'CROSS_TENANT_WRITE_ALLOWED';
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    NULL;
  END;
END $$;

RESET ROLE;
SELECT set_config('app.tenant_id', 'ent-test-tenant-a', true);
DELETE FROM solvex_enterprise.problem_submissions
 WHERE id = '00000000-0000-4000-8000-0000000000a1';
SELECT set_config('app.tenant_id', 'ent-test-tenant-b', true);
DELETE FROM solvex_enterprise.problem_submissions
 WHERE id IN (
   '00000000-0000-4000-8000-0000000000b1',
   '00000000-0000-4000-8000-0000000000c1'
 );
COMMIT;

\echo ENTERPRISE_TENANT_ISOLATION=PASS

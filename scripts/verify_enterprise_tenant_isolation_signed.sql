-- Signed two-tenant isolation proof. Run directly as solvex_iso_test
-- on the disposable test branch after migrations 0005-0009 and the
-- provision_disposable_signed_tenant_test.sql test-only helper.
-- All fixture writes are transaction-scoped and rolled back on completion.
BEGIN;
DO $proof$
DECLARE token_a text; token_b text; visible_rows integer; denied boolean := false;
BEGIN
  IF current_user <> 'solvex_iso_test' OR session_user <> 'solvex_iso_test' THEN
    RAISE EXCEPTION 'Must connect directly as solvex_iso_test';
  END IF;
  IF (SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb
        FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Isolation test role is overprivileged';
  END IF;
  token_a := solvex_private.issue_ci_isolation_token('tenant-enterprise-demo');
  token_b := solvex_private.issue_ci_isolation_token('tenant-isolation-test-b');

  PERFORM set_config('app.auth_token', token_a, true);
  IF solvex_private.current_claims()->>'tenant_id' <> 'tenant-enterprise-demo' THEN
    RAISE EXCEPTION 'Tenant A signed claim rejected';
  END IF;
  INSERT INTO solvex_enterprise.problem_submissions
    (id, tenant_id, submitted_by, title, description, industry, constraints, status)
  VALUES
    ('00000000-0000-4000-8000-0000000000a1', 'tenant-enterprise-demo', 'fixture-a',
     'Tenant A fixture', 'Disposable fixture description for tenant A', 'test', '[]'::jsonb, 'RECEIVED');

  PERFORM set_config('app.auth_token', token_b, true);
  IF solvex_private.current_claims()->>'tenant_id' <> 'tenant-isolation-test-b' THEN
    RAISE EXCEPTION 'Tenant B signed claim rejected';
  END IF;
  INSERT INTO solvex_enterprise.problem_submissions
    (id, tenant_id, submitted_by, title, description, industry, constraints, status)
  VALUES
    ('00000000-0000-4000-8000-0000000000b1', 'tenant-isolation-test-b', 'fixture-b',
     'Tenant B fixture', 'Disposable fixture description for tenant B', 'test', '[]'::jsonb, 'RECEIVED');

  PERFORM set_config('app.auth_token', token_a, true);
  SELECT count(*) INTO visible_rows FROM solvex_enterprise.problem_submissions;
  IF visible_rows <> 1 THEN RAISE EXCEPTION 'Tenant A expected one visible row, observed %', visible_rows; END IF;

  BEGIN
    INSERT INTO solvex_enterprise.problem_submissions
      (id, tenant_id, submitted_by, title, description, industry, constraints, status)
    VALUES
      ('00000000-0000-4000-8000-0000000000c1', 'tenant-isolation-test-b', 'fixture-a',
       'Cross tenant attempt', 'This write must be rejected by signed-claim RLS', 'test', '[]'::jsonb, 'RECEIVED');
    denied := false;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Cross-tenant INSERT was not rejected'; END IF;

  PERFORM set_config('app.auth_token', token_b, true);
  SELECT count(*) INTO visible_rows FROM solvex_enterprise.problem_submissions;
  IF visible_rows <> 1 THEN RAISE EXCEPTION 'Tenant B expected one visible row, observed %', visible_rows; END IF;

  PERFORM set_config('app.auth_token', '', true);
  SELECT count(*) INTO visible_rows FROM solvex_enterprise.problem_submissions;
  IF visible_rows <> 0 OR solvex_private.current_claims() IS NOT NULL THEN
    RAISE EXCEPTION 'Empty token did not fail closed';
  END IF;

  PERFORM set_config('app.auth_token', token_a, true);
  DELETE FROM solvex_enterprise.problem_submissions
   WHERE id = '00000000-0000-4000-8000-0000000000a1';
  PERFORM set_config('app.auth_token', token_b, true);
  DELETE FROM solvex_enterprise.problem_submissions
   WHERE id = '00000000-0000-4000-8000-0000000000b1';
  PERFORM set_config('app.auth_token', '', true);
  RAISE NOTICE 'SIGNED_TENANT_ISOLATION_PASS';
END
$proof$;
ROLLBACK;
SELECT 'SIGNED_TENANT_ISOLATION_PASS' AS result,
       current_user AS executed_as,
       (SELECT relrowsecurity AND relforcerowsecurity
          FROM pg_class WHERE oid = 'solvex_enterprise.problem_submissions'::regclass) AS forced_rls,
       (SELECT count(*) FROM solvex_enterprise.problem_submissions
         WHERE id IN ('00000000-0000-4000-8000-0000000000a1',
                      '00000000-0000-4000-8000-0000000000b1',
                      '00000000-0000-4000-8000-0000000000c1')) AS leftover_fixtures;

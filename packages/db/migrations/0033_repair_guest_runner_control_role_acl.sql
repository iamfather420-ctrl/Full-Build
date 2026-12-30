-- Remove legacy full-CRUD grants from roles that do not operate guest sessions/runs.
-- The customer preview API uses the restricted runtime role; the isolated runner
-- uses the restricted worker role. Verifier/control roles must not mutate or
-- delete guest execution state or receipts.
BEGIN;

DO $revoke_guest_control_acl$
DECLARE
  role_name TEXT;
  grant_row RECORD;
  protected_roles TEXT[] := ARRAY[
    'solvex_enterprise_verifier',
    'solvex_enterprise_verifier_control',
    'solvex_enterprise_dispatch_control'
  ];
BEGIN
  IF to_regclass('solvex_enterprise.guest_test_sessions') IS NULL
     OR to_regclass('solvex_enterprise.guest_test_runs') IS NULL THEN
    RAISE EXCEPTION 'Guest session and run tables must exist before ACL repair.';
  END IF;

  FOREACH role_name IN ARRAY protected_roles LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      RAISE EXCEPTION 'Required guest control role is missing: %', role_name;
    END IF;

    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_test_sessions, solvex_enterprise.guest_test_runs FROM %I',
      role_name
    );

    FOR grant_row IN
      SELECT table_name, column_name, privilege_type
        FROM information_schema.column_privileges
       WHERE grantee = role_name
         AND table_schema = 'solvex_enterprise'
         AND table_name IN ('guest_test_sessions', 'guest_test_runs')
    LOOP
      EXECUTE format(
        'REVOKE %s (%I) ON TABLE solvex_enterprise.%I FROM %I',
        grant_row.privilege_type,
        grant_row.column_name,
        grant_row.table_name,
        role_name
      );
    END LOOP;
  END LOOP;
END
$revoke_guest_control_acl$;

DO $verify_guest_control_acl$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM information_schema.table_privileges
     WHERE table_schema = 'solvex_enterprise'
       AND table_name IN ('guest_test_sessions', 'guest_test_runs')
       AND grantee IN (
         'solvex_enterprise_verifier',
         'solvex_enterprise_verifier_control',
         'solvex_enterprise_dispatch_control'
       )
  ) THEN
    RAISE EXCEPTION 'Verifier/control roles retain table privileges on guest session or run state.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM information_schema.column_privileges
     WHERE table_schema = 'solvex_enterprise'
       AND table_name IN ('guest_test_sessions', 'guest_test_runs')
       AND grantee IN (
         'solvex_enterprise_verifier',
         'solvex_enterprise_verifier_control',
         'solvex_enterprise_dispatch_control'
       )
  ) THEN
    RAISE EXCEPTION 'Verifier/control roles retain column privileges on guest session or run state.';
  END IF;

  -- Direct grants are not the whole effective-privilege surface: PostgreSQL
  -- role membership can confer access without an ACL row for the member role.
  -- Check the actual effective rights on both protected relations and every
  -- column. If access is inherited, abort rather than silently alter memberships.
  IF EXISTS (
    SELECT 1
      FROM pg_roles protected_role
      JOIN pg_class relation
        ON relation.oid IN (
          'solvex_enterprise.guest_test_sessions'::regclass,
          'solvex_enterprise.guest_test_runs'::regclass
        )
     WHERE protected_role.rolname IN (
       'solvex_enterprise_verifier',
       'solvex_enterprise_verifier_control',
       'solvex_enterprise_dispatch_control'
     )
       AND (
         has_table_privilege(protected_role.rolname, relation.oid, 'SELECT')
         OR has_table_privilege(protected_role.rolname, relation.oid, 'INSERT')
         OR has_table_privilege(protected_role.rolname, relation.oid, 'UPDATE')
         OR has_table_privilege(protected_role.rolname, relation.oid, 'DELETE')
         OR has_table_privilege(protected_role.rolname, relation.oid, 'TRUNCATE')
         OR has_table_privilege(protected_role.rolname, relation.oid, 'REFERENCES')
         OR has_table_privilege(protected_role.rolname, relation.oid, 'TRIGGER')
       )
  ) THEN
    RAISE EXCEPTION 'Verifier/control roles retain effective table privileges on guest session or run state, possibly through role membership.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_roles protected_role
      JOIN pg_class relation
        ON relation.oid IN (
          'solvex_enterprise.guest_test_sessions'::regclass,
          'solvex_enterprise.guest_test_runs'::regclass
        )
      JOIN pg_attribute column_info
        ON column_info.attrelid = relation.oid
       AND column_info.attnum > 0
       AND NOT column_info.attisdropped
     WHERE protected_role.rolname IN (
       'solvex_enterprise_verifier',
       'solvex_enterprise_verifier_control',
       'solvex_enterprise_dispatch_control'
     )
       AND (
         has_column_privilege(protected_role.rolname, relation.oid, column_info.attnum, 'SELECT')
         OR has_column_privilege(protected_role.rolname, relation.oid, column_info.attnum, 'INSERT')
         OR has_column_privilege(protected_role.rolname, relation.oid, column_info.attnum, 'UPDATE')
         OR has_column_privilege(protected_role.rolname, relation.oid, column_info.attnum, 'REFERENCES')
       )
  ) THEN
    RAISE EXCEPTION 'Verifier/control roles retain effective column privileges on guest session or run state, possibly through role membership.';
  END IF;
END
$verify_guest_control_acl$;

COMMIT;

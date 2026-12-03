\set ON_ERROR_STOP on

-- These roles are test fixtures only on the disposable migration branch.
-- They are never created by production migrations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    CREATE ROLE solvex_enterprise_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    CREATE ROLE solvex_enterprise_worker LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    CREATE ROLE solvex_enterprise_verifier LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
  END IF;
END $$;

\i packages/db/migrations/0005_enterprise_problem_intake.sql
\i packages/db/migrations/0006_enterprise_solution_jobs.sql
\i packages/db/migrations/0007_enterprise_worker_dispatch_nonces.sql
\i packages/db/migrations/0008_enterprise_independent_verifier.sql
\i packages/db/migrations/0009_enterprise_runtime_least_privilege.sql
\i packages/db/migrations/0010_enterprise_worker_least_privilege.sql
\i packages/db/migrations/0011_enterprise_solution_proposals.sql

DO $$
DECLARE
  relation_name TEXT;
  required_tables TEXT[] := ARRAY[
    'problem_submissions','problem_reviews','solution_jobs','solution_job_reviews',
    'solution_job_stage_evidence','worker_dispatch_nonces','solution_job_artifacts',
    'solution_job_verifications','verifier_attestation_nonces','solution_job_proposals'
  ];
  role_name TEXT;
BEGIN
  FOREACH relation_name IN ARRAY required_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'solvex_enterprise'
        AND c.relname = relation_name
        AND c.relrowsecurity
        AND c.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'Required enterprise table missing or RLS not enabled and forced: %', relation_name;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
       WHERE schemaname = 'solvex_enterprise'
         AND tablename = relation_name
         AND policyname = relation_name || '_tenant_isolation'
         AND cmd = 'ALL'
         AND qual LIKE '%app.tenant_id%'
         AND with_check LIKE '%app.tenant_id%'
    ) THEN
      RAISE EXCEPTION 'Required tenant isolation policy missing or incomplete: %', relation_name;
    END IF;
  END LOOP;

  FOREACH role_name IN ARRAY ARRAY[
    'solvex_enterprise_runtime','solvex_enterprise_worker','solvex_enterprise_verifier'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = role_name
         AND rolcanlogin
         AND NOT rolsuper
         AND NOT rolbypassrls
         AND NOT rolcreaterole
    ) THEN
      RAISE EXCEPTION 'Enterprise role is missing or has unsafe attributes: %', role_name;
    END IF;
  END LOOP;

  IF NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.worker_dispatch_nonces','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.worker_dispatch_nonces','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.problem_submissions','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','SELECT')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','status','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','worker_id','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','worker_profile','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','source_sha256','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','started_at','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','finished_at','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','status','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','duration_ms','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','source_sha256','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','customer_evidence','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','reason','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','recorded_at','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.problem_submissions','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_reviews','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_artifacts','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_verifications','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.verifier_attestation_nonces','INSERT') THEN
    RAISE EXCEPTION 'Worker role grants are missing or overbroad.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM information_schema.column_privileges
     WHERE grantee = 'solvex_enterprise_worker'
       AND table_schema = 'solvex_enterprise'
       AND privilege_type = 'UPDATE'
       AND NOT (
         (table_name = 'solution_jobs' AND column_name IN ('status','worker_id','worker_profile','source_sha256','started_at','finished_at'))
         OR (table_name = 'solution_job_stage_evidence' AND column_name IN ('status','duration_ms','source_sha256','customer_evidence','reason','recorded_at'))
       )
  ) THEN
    RAISE EXCEPTION 'Worker role has UPDATE privileges outside the explicit worker column allowlist.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_auth_members m
      JOIN pg_roles member_role ON member_role.oid = m.member
     WHERE member_role.rolname = 'solvex_enterprise_worker'
  ) THEN
    RAISE EXCEPTION 'Worker role inherits privileges through role membership.';
  END IF;

  IF NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.verifier_attestation_nonces','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_verifications','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_artifacts','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_jobs','UPDATE')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_reviews','INSERT') THEN
    RAISE EXCEPTION 'Verifier role grants are missing or overbroad.';
  END IF;


  -- Runtime must have no table-wide UPDATE/DELETE, no nonce access, and only
  -- the explicitly approved column-level updates from migration 0009.
  IF EXISTS (
    SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'solvex_enterprise'
       AND c.relkind = 'r'
       AND (
         has_table_privilege('solvex_enterprise_runtime', c.oid, 'UPDATE')
         OR has_table_privilege('solvex_enterprise_runtime', c.oid, 'DELETE')
       )
  ) THEN
    RAISE EXCEPTION 'Runtime role has table-wide UPDATE or DELETE on an enterprise table.';
  END IF;

  IF has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.worker_dispatch_nonces','SELECT')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.worker_dispatch_nonces','INSERT')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.verifier_attestation_nonces','SELECT')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.verifier_attestation_nonces','INSERT') THEN
    RAISE EXCEPTION 'Runtime role must not access worker or verifier replay nonce tables.';
  END IF;

  IF NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_submissions','status','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_submissions','updated_at','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_submissions','tenant_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_submissions','id','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_jobs','status','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_jobs','worker_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_jobs','tenant_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_jobs','authorization_review_id','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_stage_evidence','status','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_stage_evidence','source_sha256','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_stage_evidence','tenant_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_stage_evidence','solution_job_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_artifacts','object_key','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_verifications','verdict','UPDATE') THEN
    RAISE EXCEPTION 'Runtime column-level UPDATE grants are missing or overbroad.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM information_schema.column_privileges
     WHERE grantee = 'solvex_enterprise_runtime'
       AND table_schema = 'solvex_enterprise'
       AND privilege_type = 'UPDATE'
       AND NOT (
         (table_name = 'problem_submissions' AND column_name IN ('status','updated_at'))
         OR (table_name = 'solution_jobs' AND column_name IN ('status','worker_id','worker_profile','source_sha256','started_at','finished_at'))
         OR (table_name = 'solution_job_stage_evidence' AND column_name IN ('status','duration_ms','source_sha256','customer_evidence','reason','recorded_at'))
       )
  ) THEN
    RAISE EXCEPTION 'Runtime role has an UPDATE grant outside the explicit column allowlist.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_auth_members m
      JOIN pg_roles member_role ON member_role.oid = m.member
     WHERE member_role.rolname = 'solvex_enterprise_runtime'
  ) THEN
    RAISE EXCEPTION 'Runtime role inherits privileges through role membership.';
  END IF;

  IF NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_artifacts','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_verifications','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_proposals','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_proposals','INSERT') THEN
    RAISE EXCEPTION 'Runtime role is missing required customer evidence persistence/read privileges.';
  END IF;
END $$;

SELECT
  'ENTERPRISE_MIGRATIONS_VERIFIED' AS state,
  count(*)::integer AS forced_rls_tables
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'solvex_enterprise'
  AND c.relname IN (
    'problem_submissions','problem_reviews','solution_jobs','solution_job_reviews',
    'solution_job_stage_evidence','worker_dispatch_nonces','solution_job_artifacts',
    'solution_job_verifications','verifier_attestation_nonces','solution_job_proposals'
  )
  AND c.relrowsecurity
  AND c.relforcerowsecurity;

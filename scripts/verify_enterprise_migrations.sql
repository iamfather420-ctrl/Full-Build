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

DO $$
DECLARE
  relation_name TEXT;
  required_tables TEXT[] := ARRAY[
    'problem_submissions','problem_reviews','solution_jobs','solution_job_reviews',
    'solution_job_stage_evidence','worker_dispatch_nonces','solution_job_artifacts',
    'solution_job_verifications','verifier_attestation_nonces'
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
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_jobs','SELECT')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','status','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','duration_ms','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','source_sha256','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','customer_evidence','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','reason','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_stage_evidence','recorded_at','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_reviews','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_verifications','INSERT') THEN
    RAISE EXCEPTION 'Worker role grants are missing or overbroad.';
  END IF;

  IF NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.verifier_attestation_nonces','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_verifications','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_artifacts','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_jobs','UPDATE')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_reviews','INSERT') THEN
    RAISE EXCEPTION 'Verifier role grants are missing or overbroad.';
  END IF;

  IF NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_artifacts','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_verifications','SELECT') THEN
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
    'solution_job_verifications','verifier_attestation_nonces'
  )
  AND c.relrowsecurity
  AND c.relforcerowsecurity;

-- CI contract: includes Daisy Neon memory/index migrations and verifies forced tenant RLS.
\set ON_ERROR_STOP on

-- Serialize this shared disposable migration endpoint across independent CI runs.
-- Session-level lock is automatically released if psql exits on any error.
SELECT pg_advisory_lock(74102026, 1);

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
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_dispatch_control') THEN
    CREATE ROLE solvex_enterprise_dispatch_control LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier_control') THEN
    CREATE ROLE solvex_enterprise_verifier_control LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
  END IF;
END $$;

\i packages/db/migrations/0005_enterprise_problem_intake.sql
\i packages/db/migrations/0006_enterprise_solution_jobs.sql
\i packages/db/migrations/0007_enterprise_worker_dispatch_nonces.sql
\i packages/db/migrations/0008_enterprise_independent_verifier.sql

-- This script is rerun against a persistent disposable Neon branch. Remove only
-- the AGATE SET ROLE membership left by a previous pass before rechecking the
-- strict 0009 no-membership invariant. Migration 0037 recreates it with
-- INHERIT FALSE and SET TRUE. Any unrelated runtime role membership still fails.
DO $agate_membership_reset$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_agate_runtime')
     AND EXISTS (
       SELECT 1 FROM pg_auth_members m
       JOIN pg_roles member_role ON member_role.oid = m.member
       JOIN pg_roles granted_role ON granted_role.oid = m.roleid
       WHERE member_role.rolname = 'solvex_enterprise_runtime'
         AND granted_role.rolname = 'solvex_agate_runtime'
     ) THEN
    EXECUTE 'REVOKE solvex_agate_runtime FROM solvex_enterprise_runtime';
  END IF;
END $agate_membership_reset$;

-- Use a transaction-scoped lock for the privilege-heavy runtime grants as well.
-- This remains effective even when the disposable Neon URL is transaction-pooled.
BEGIN;
SELECT pg_advisory_xact_lock(74102026, 1);
\i packages/db/migrations/0009_enterprise_runtime_least_privilege.sql
COMMIT;

\i packages/db/migrations/0010_enterprise_worker_least_privilege.sql
\i packages/db/migrations/0012_guest_pre_purchase_isolation.sql
\i packages/db/migrations/0013_guest_runner_dispatch_nonce.sql
\i packages/db/migrations/0014_guest_runner_least_privilege.sql

-- Reproduce the legacy production default ACL before creating the mesh tables.
-- Migration 010 must revoke this from every service role.
ALTER DEFAULT PRIVILEGES IN SCHEMA solvex_enterprise
  GRANT ALL ON TABLES TO
    solvex_enterprise_runtime,
    solvex_enterprise_worker,
    solvex_enterprise_verifier,
    solvex_enterprise_dispatch_control,
    solvex_enterprise_verifier_control;
ALTER DEFAULT PRIVILEGES IN SCHEMA solvex_enterprise
  GRANT ALL ON SEQUENCES TO
    solvex_enterprise_runtime,
    solvex_enterprise_worker,
    solvex_enterprise_verifier,
    solvex_enterprise_dispatch_control,
    solvex_enterprise_verifier_control;

\i packages/db/migrations/0011_enterprise_integrity_assessments.sql
\i migrations/006_solvex_business_node_mesh.sql
\i migrations/007_solvex_node_audit_chain.sql
-- Restore the legacy boolean purchase-claim function contract on the
-- persistent disposable branch before migration 008 is replayed. This is
-- test-fixture normalization only; production migrations are not rewritten.
DO $legacy_claim_function_reset$
DECLARE
  claim_oid oid;
BEGIN
  claim_oid := to_regprocedure('solvex_enterprise.claim_business_node_purchase(uuid,text,bpchar)');
  IF claim_oid IS NOT NULL AND pg_get_function_result(claim_oid) <> 'boolean' THEN
    EXECUTE 'DROP FUNCTION solvex_enterprise.claim_business_node_purchase(uuid, text, char)';
  END IF;
END $legacy_claim_function_reset$;

\i migrations/008_solvex_purchase_verification_provenance.sql
\i migrations/009_solvex_node_inbox_delivery.sql
\i migrations/010_solvex_node_runtime_least_privilege.sql
-- 0040 alters public_business_inquiries; its prerequisites must run first.
-- Both are idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS).
\i packages/db/migrations/0015_public_business_inquiry_intake.sql
\i packages/db/migrations/0017_public_inquiry_admin_inbox.sql
\i packages/db/migrations/0018_customer_job_bound_guest_testing.sql
\i packages/db/migrations/0019_anonymous_guest_workspace.sql
\i packages/db/migrations/0021_enterprise_stage_running_receipts.sql
\i packages/db/migrations/0023_enterprise_problem_attachments.sql
\i packages/db/migrations/0025_problem_supporting_documents.sql
\i packages/db/migrations/0026_mmti_durable_track_queue.sql
\i packages/db/migrations/0027_daisy_neon_learning_bubbles.sql
\i packages/db/migrations/0028_repair_problem_attachment_acl.sql
\i packages/db/migrations/0029_mmti_track_queue_rls_policy_repair.sql
\i packages/db/migrations/0030_repair_business_node_service_role_grants.sql
\i packages/db/migrations/0031_daisy_memory_recursive_index.sql
\i packages/db/migrations/0032_reassert_worker_least_privilege.sql
\i packages/db/migrations/0033_repair_guest_runner_control_role_acl.sql
\i packages/db/migrations/0034_irs_first_revenue_ledger.sql
\i packages/db/migrations/0035_marketplace_canonical_lifecycle.sql
\i packages/db/migrations/0036_irs_first_retained_earnings_and_banking_capital.sql
\i packages/db/migrations/0037_agate_node_identity_runtime.sql
\i packages/db/migrations/0038_variable_company_node_entitlements.sql
\i packages/db/migrations/0039_enterprise_17_section_engineering_spec.sql
\i packages/db/migrations/0040_government_procurement_inquiry_type.sql
\i packages/db/migrations/0041_stage22_products.sql
\i packages/db/migrations/0042_stage6_corrections_owner_bypass_migration_ledger.sql
\i packages/db/migrations/0043_stage22_wiring_ledger_sha.sql
\i packages/db/migrations/0044_solution_job_heartbeat.sql
\i packages/db/migrations/0045_solution_job_lease.sql
\i packages/db/migrations/0046_migration_rerun_safety.sql

DO $agate_variable_entitlements$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_agate_runtime'
       AND NOT rolcanlogin
       AND NOT rolsuper
       AND NOT rolbypassrls
  ) THEN
    RAISE EXCEPTION 'AGATE runtime role must be NOLOGIN, NOSUPERUSER, and NOBYPASSRLS.';
  END IF;
  IF NOT pg_has_role('solvex_enterprise_runtime', 'solvex_agate_runtime', 'MEMBER') THEN
    RAISE EXCEPTION 'Enterprise runtime must be able to assume the dedicated AGATE role.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_auth_members m
    JOIN pg_roles member_role ON member_role.oid = m.member
    JOIN pg_roles granted_role ON granted_role.oid = m.roleid
    WHERE member_role.rolname = 'solvex_enterprise_runtime'
      AND granted_role.rolname = 'solvex_agate_runtime'
      AND m.inherit_option = false
      AND m.set_option = true
      AND m.admin_option = false
  ) THEN
    RAISE EXCEPTION 'AGATE role membership must allow explicit SET ROLE only, with no inherited or admin privileges.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'agate' AND c.relname = 'agate_node_identities'
       AND c.relrowsecurity AND c.relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'agate' AND c.relname = 'agate_node_nonces'
       AND c.relrowsecurity AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'AGATE identity and nonce tables must force row-level security.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'agate' AND tablename = 'agate_node_identities'
       AND policyname = 'agate_node_identities_tenant_isolation'
       AND qual LIKE '%app.tenant_id%' AND with_check LIKE '%app.tenant_id%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'agate' AND tablename = 'agate_node_nonces'
       AND policyname = 'agate_node_nonces_tenant_isolation'
       AND qual LIKE '%app.tenant_id%' AND with_check LIKE '%app.tenant_id%'
  ) THEN
    RAISE EXCEPTION 'AGATE identity and nonce tables require tenant-scoped RLS policies.';
  END IF;
  IF NOT has_table_privilege('solvex_agate_runtime', 'agate.agate_node_identities', 'SELECT')
     OR NOT has_table_privilege('solvex_agate_runtime', 'agate.agate_node_identities', 'INSERT')
     OR NOT has_table_privilege('solvex_agate_runtime', 'agate.agate_node_identities', 'UPDATE')
     OR NOT has_table_privilege('solvex_agate_runtime', 'agate.agate_node_nonces', 'SELECT')
     OR NOT has_table_privilege('solvex_agate_runtime', 'agate.agate_node_nonces', 'INSERT')
     OR has_table_privilege('solvex_agate_runtime', 'agate.agate_node_nonces', 'UPDATE')
     OR has_table_privilege('solvex_agate_runtime', 'agate.agate_node_nonces', 'DELETE') THEN
    RAISE EXCEPTION 'AGATE runtime grants are missing or exceed the replay-protection allowlist.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'solvex_enterprise' AND table_name = 'business_nodes'
       AND column_name = 'company_name'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'solvex_enterprise' AND table_name = 'business_nodes'
       AND column_name = 'solution_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'solvex_enterprise' AND table_name = 'software_purchase_entitlements'
       AND column_name = 'nodes_allowed'
  ) THEN
    RAISE EXCEPTION 'Variable company/solution node entitlement columns are missing.';
  END IF;
  IF to_regprocedure('solvex_enterprise.record_verified_software_purchase(uuid,text,text,text,integer,text,bpchar,text,bpchar)') IS NULL
     OR to_regprocedure('solvex_enterprise.claim_business_node_purchase(uuid,text,bpchar)') IS NULL
     OR pg_get_function_result(to_regprocedure('solvex_enterprise.claim_business_node_purchase(uuid,text,bpchar)')) <> 'boolean'
     OR to_regprocedure('solvex_enterprise.claim_business_node_purchase_with_range(uuid,text,bpchar)') IS NULL
     OR pg_get_function_result(to_regprocedure('solvex_enterprise.claim_business_node_purchase_with_range(uuid,text,bpchar)')) <> 'integer'
     OR NOT has_function_privilege('solvex_enterprise_runtime',
       'solvex_enterprise.claim_business_node_purchase_with_range(uuid,text,bpchar)', 'EXECUTE')
     OR NOT has_function_privilege('solvex_enterprise_runtime',
       'solvex_enterprise.claim_business_node_purchase(uuid,text,bpchar)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Variable purchase verification and backward-compatible exact-range atomic issuance functions are missing or inaccessible.';
  END IF;
END
$agate_variable_entitlements$;


DO $daisy_index_policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'solvex_enterprise'
       AND tablename = 'daisy_memory_indexes'
       AND policyname = 'daisy_memory_indexes_tenant_isolation'
       AND roles = ARRAY['solvex_enterprise_runtime']::name[]
       AND cmd = 'ALL'
       AND qual LIKE '%app.tenant_id%'
       AND with_check LIKE '%app.tenant_id%'
  ) THEN
    RAISE EXCEPTION 'Daisy memory index must have a runtime-only tenant isolation policy.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'solvex_enterprise'
       AND tablename = 'daisy_memory_indexes'
       AND roles @> ARRAY['public']::name[]
  ) THEN
    RAISE EXCEPTION 'Daisy memory index must not expose a PUBLIC RLS policy.';
  END IF;
END
$daisy_index_policy$;

DO $engineering_spec$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'solvex_enterprise'
       AND table_name = 'problem_submissions'
       AND column_name = 'engineering_spec'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'solvex_enterprise.problem_submissions'::regclass
       AND conname = 'problem_submissions_engineering_spec_check'
  ) THEN
    RAISE EXCEPTION 'The 17-section engineering specification column or shape constraint is missing.';
  END IF;
END
$engineering_spec$;

DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'solvex_enterprise.solution_job_stage_evidence'::regclass
       AND conname = 'solution_job_stage_evidence_status_check'
       AND pg_get_constraintdef(oid) LIKE '%RUNNING%'
  ) THEN
    RAISE EXCEPTION 'Stage evidence schema does not permit the persisted RUNNING lifecycle state.';
  END IF;
END
$verify$;


DO $$
DECLARE
  relation_name TEXT;
  required_tables TEXT[] := ARRAY[
    'problem_submissions','problem_reviews','solution_jobs','solution_job_reviews',
    'solution_job_stage_evidence','worker_dispatch_nonces','solution_job_artifacts',
    'solution_job_verifications','verifier_attestation_nonces',
    'business_nodes','software_purchase_entitlements','business_node_messages','business_node_audit',
    'solution_job_integrity_assessments','solution_job_jit_candidates','problem_attachments',
    'guest_test_sessions','guest_test_runs','guest_workspace_sessions',
    'problem_supporting_documents','mmti_track_jobs','daisy_learning_bubbles','daisy_memory_indexes'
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
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.problem_attachments','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_jit_candidates','SELECT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.problem_attachments','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.problem_attachments','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.problem_attachments','DELETE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_jit_candidates','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_jit_candidates','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_jit_candidates','DELETE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_attachments','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_attachments','INSERT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.problem_attachments','SELECT')
     OR has_table_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.problem_attachments','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_jit_candidates','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_jit_candidates','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','SELECT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','INSERT')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','lease_owner','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','lease_expires_at','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','payload','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','result','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','payload','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','result','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','UPDATE')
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
         privilege_type = 'UPDATE' AND (
           (table_name = 'solution_jobs' AND column_name IN ('status','worker_id','worker_profile','source_sha256','started_at','finished_at','last_heartbeat_at','lease_owner','lease_expires_at','lease_fencing_token'))
           OR (table_name = 'solution_job_stage_evidence' AND column_name IN ('status','duration_ms','source_sha256','customer_evidence','reason','recorded_at'))
           OR (table_name = 'guest_test_runs' AND column_name IN ('status','started_at','finished_at','receipt','dispatch_nonce_sha256'))
           OR (table_name = 'mmti_track_jobs' AND column_name IN ('status','attempt_count','available_at','lease_owner','lease_expires_at','last_error_code','updated_at','finished_at','result','payload'))
           OR (table_name = 'stage22_products')
         )
       )
  ) THEN
    RAISE EXCEPTION 'Worker role has column-level privileges outside the explicit worker column allowlist.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM information_schema.table_privileges
     WHERE table_schema = 'solvex_enterprise'
       AND table_name IN ('business_nodes','software_purchase_entitlements','business_node_messages','business_node_audit','solution_job_integrity_assessments')
       AND grantee IN (
         'solvex_enterprise_worker',
         'solvex_enterprise_verifier',
         'solvex_enterprise_dispatch_control',
         'solvex_enterprise_verifier_control'
       )
  ) THEN
    RAISE EXCEPTION 'Non-runtime service roles retain direct privileges on business-node mesh tables.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_default_acl d
      CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
     WHERE d.defaclnamespace = 'solvex_enterprise'::regnamespace
       AND d.defaclobjtype IN ('r','S')
       AND acl.grantee IN (
         'solvex_enterprise_runtime'::regrole,
         'solvex_enterprise_worker'::regrole,
         'solvex_enterprise_verifier'::regrole,
         'solvex_enterprise_dispatch_control'::regrole,
         'solvex_enterprise_verifier_control'::regrole
       )
  ) THEN
    RAISE EXCEPTION 'Enterprise schema still grants broad default table privileges to service roles.';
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
         (c.relname <> 'stage22_products' AND has_table_privilege('solvex_enterprise_runtime', c.oid, 'UPDATE'))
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
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_verifications','verdict','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_supporting_documents','solution_job_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_supporting_documents','tenant_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_supporting_documents','problem_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.problem_supporting_documents','original_storage_key','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_workspace_sessions','submission_count','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_workspace_sessions','last_seen_at','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_workspace_sessions','tenant_id','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_workspace_sessions','token_sha256','UPDATE') THEN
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
         OR (table_name = 'solution_jobs' AND column_name IN ('status','worker_id','worker_profile','source_sha256','started_at','finished_at','lease_owner','lease_expires_at','lease_fencing_token'))
         OR (table_name = 'solution_job_stage_evidence' AND column_name IN ('status','duration_ms','source_sha256','customer_evidence','reason','recorded_at'))
          OR (table_name = 'business_nodes' AND column_name IN ('state','assigned_email','invite_token_hash','invite_expires_at','invited_at','device_id','device_label','public_key_pem','public_key_sha256','activated_at','last_seen_at','last_heartbeat_sha256','revoked_at','updated_at'))
          OR (table_name = 'software_purchase_entitlements' AND column_name IN ('nodes_issued'))
          OR (table_name = 'business_node_messages' AND column_name IN ('delivered_at'))
          OR (table_name = 'guest_test_sessions' AND column_name IN ('status','runs_used','revoked_at'))
          OR (table_name = 'guest_test_grants' AND column_name IN ('status','runs_used','revoked_at','revocation_reason'))
          OR (table_name = 'guest_test_runs' AND column_name IN ('status','started_at','finished_at','receipt'))
          OR (table_name = 'guest_workspace_sessions' AND column_name IN ('submission_count','last_seen_at'))
         OR (table_name = 'mmti_track_jobs' AND column_name IN ('status','attempt_count','available_at','lease_owner','lease_expires_at','last_error_code','updated_at','finished_at','result','payload'))
          OR (table_name = 'problem_supporting_documents' AND column_name IN ('solution_job_id'))
         OR (table_name = 'daisy_learning_bubbles' AND column_name IN ('bubble_id','version','content','content_sha256','source_sha256','captured_content_sha256','evidence_refs','verification','license_status','training_eligibility','paradox_ids','node_ids','tether_ids','context','history','captured_at','updated_at'))
         OR (table_name = 'daisy_memory_indexes' AND column_name IN ('index_sha256','index_payload','record_count','updated_at'))
         OR (table_name = 'marketplace_canonical_products' AND column_name IN ('state','current_version','artifact_sha256','source_sha256','listed_price_cents','currency','license_class','publication_blocked_reasons','record_json','updated_at','candidate_id'))
         OR (table_name = 'stage22_products')
       )
  ) THEN
    RAISE EXCEPTION 'Runtime role has an UPDATE grant outside the explicit column allowlist.';
  END IF;

  -- The runtime role may have exactly one narrowly scoped membership:
  -- AGATE is available only through explicit SET ROLE, never implicit INHERIT.
  -- Reject every other membership and verify the PostgreSQL 16+ membership flags.
  IF NOT EXISTS (
    SELECT 1
      FROM pg_auth_members m
      JOIN pg_roles member_role ON member_role.oid = m.member
      JOIN pg_roles granted_role ON granted_role.oid = m.roleid
     WHERE member_role.rolname = 'solvex_enterprise_runtime'
       AND granted_role.rolname = 'solvex_agate_runtime'
       AND m.inherit_option IS FALSE
       AND m.set_option IS TRUE
       AND m.admin_option IS FALSE
  ) OR EXISTS (
    SELECT 1
      FROM pg_auth_members m
      JOIN pg_roles member_role ON member_role.oid = m.member
      JOIN pg_roles granted_role ON granted_role.oid = m.roleid
     WHERE member_role.rolname = 'solvex_enterprise_runtime'
       AND NOT (
         granted_role.rolname = 'solvex_agate_runtime'
         AND m.inherit_option IS FALSE
         AND m.set_option IS TRUE
         AND m.admin_option IS FALSE
       )
  ) THEN
    RAISE EXCEPTION 'Runtime role has an unexpected or implicitly inheritable role membership.';
  END IF;

  IF NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_artifacts','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_verifications','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.business_nodes','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.business_nodes','INSERT')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_nodes','state','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_nodes','invite_token_hash','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_nodes','public_key_pem','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_nodes','last_heartbeat_sha256','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_nodes','revoked_at','UPDATE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.software_purchase_entitlements','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.software_purchase_entitlements','INSERT')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.software_purchase_entitlements','nodes_issued','UPDATE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.business_node_messages','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.business_node_messages','INSERT')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_node_messages','delivered_at','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_node_messages','body','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.business_node_messages','tenant_id','UPDATE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.business_node_audit','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.business_node_audit','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_integrity_assessments','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_integrity_assessments','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_workspace_sessions','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_workspace_sessions','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','INSERT')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','status','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','payload','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','result','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','UPDATE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','INSERT')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','index_sha256','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','index_payload','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','record_count','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','updated_at','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_memory_indexes','tenant_id','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.daisy_memory_indexes','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.daisy_memory_indexes','SELECT')
     OR has_table_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.daisy_memory_indexes','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier_control','solvex_enterprise.daisy_memory_indexes','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_learning_bubbles','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_learning_bubbles','INSERT')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_learning_bubbles','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_learning_bubbles','content','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.daisy_learning_bubbles','updated_at','UPDATE') THEN
    RAISE EXCEPTION 'Runtime role is missing required customer evidence persistence/read privileges.';
  END IF;
END $$;


-- Exercise inbox delivery as the restricted runtime role, not as the migration owner.
-- This proves the column-level delivered_at grant and tenant RLS permit the intended operation.
BEGIN;
SELECT set_config('app.tenant_id', '00000000-0000-4000-8000-000000000001', true);
INSERT INTO solvex_enterprise.business_node_messages (
  id, tenant_id, client_message_id, from_node, to_node, body, body_sha256, signature
) VALUES (
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000003',
  1, 2, 'disposable inbox grant probe', repeat('a', 64), 'test-signature'
);
GRANT solvex_enterprise_runtime TO CURRENT_USER;
SET LOCAL ROLE solvex_enterprise_runtime;
SELECT set_config('app.tenant_id', '00000000-0000-4000-8000-000000000001', true);
SELECT count(*) AS delivered_messages
  FROM solvex_enterprise.deliver_business_node_inbox(
    '00000000-0000-4000-8000-000000000001', 2
  );
RESET ROLE;
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM solvex_enterprise.business_node_messages
     WHERE id = '00000000-0000-4000-8000-000000000002'
       AND tenant_id = '00000000-0000-4000-8000-000000000001'
       AND delivered_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Runtime inbox delivery did not set delivered_at under tenant RLS.';
  END IF;
END $verify$;
ROLLBACK;

-- Verify newly created tables no longer inherit service-role CRUD grants.
BEGIN;
CREATE TABLE solvex_enterprise.__default_acl_probe (id UUID PRIMARY KEY);
DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM information_schema.table_privileges
     WHERE table_schema = 'solvex_enterprise'
       AND table_name = '__default_acl_probe'
       AND grantee IN (
         'solvex_enterprise_runtime',
         'solvex_enterprise_worker',
         'solvex_enterprise_verifier',
         'solvex_enterprise_dispatch_control',
         'solvex_enterprise_verifier_control'
       )
  ) THEN
    RAISE EXCEPTION 'New enterprise tables still inherit service-role privileges.';
  END IF;
END
$verify$;
DROP TABLE solvex_enterprise.__default_acl_probe;
CREATE SEQUENCE solvex_enterprise.__default_acl_probe_seq;
DO $verify$
BEGIN
  IF has_sequence_privilege('solvex_enterprise_runtime','solvex_enterprise.__default_acl_probe_seq','USAGE')
     OR has_sequence_privilege('solvex_enterprise_runtime','solvex_enterprise.__default_acl_probe_seq','SELECT')
     OR has_sequence_privilege('solvex_enterprise_runtime','solvex_enterprise.__default_acl_probe_seq','UPDATE')
     OR has_sequence_privilege('solvex_enterprise_worker','solvex_enterprise.__default_acl_probe_seq','USAGE')
     OR has_sequence_privilege('solvex_enterprise_verifier','solvex_enterprise.__default_acl_probe_seq','USAGE')
     OR has_sequence_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.__default_acl_probe_seq','USAGE')
     OR has_sequence_privilege('solvex_enterprise_verifier_control','solvex_enterprise.__default_acl_probe_seq','USAGE') THEN
    RAISE EXCEPTION 'New enterprise sequences still inherit service-role privileges.';
  END IF;
END
$verify$;
DROP SEQUENCE solvex_enterprise.__default_acl_probe_seq;

-- Apply the customer-owned Stage 4 schema only on this pinned disposable Neon branch.

DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'solvex_enterprise'
       AND c.relname IN (
         'solution_job_jit_candidates',
         'guest_test_grants',
         'solution_job_customer_test_receipts'
       )
       AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'Stage 4 customer artifact/grant/receipt tables must enforce tenant RLS.';
  END IF;
  IF NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_jit_candidates','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_test_grants','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_customer_test_receipts','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_jit_candidates','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_jit_candidates','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_customer_test_receipts','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_verifier_control','solvex_enterprise.solution_job_jit_candidates','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_verifier_control','solvex_enterprise.solution_job_customer_test_receipts','SELECT')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_jit_candidates','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_jit_candidates','DELETE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_test_grants','DELETE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_test_grants','token_sha256','UPDATE')
     OR has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_test_grants','artifact_sha256','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_customer_test_receipts','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_customer_test_receipts','DELETE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_jit_candidates','INSERT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.guest_test_grants','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_jit_candidates','INSERT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.guest_test_grants','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier_control','solvex_enterprise.guest_test_grants','SELECT')
     OR has_table_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.solution_job_jit_candidates','SELECT')
     OR has_table_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.guest_test_grants','SELECT')
     OR has_table_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.solution_job_customer_test_receipts','SELECT') THEN
    RAISE EXCEPTION 'Stage 4/5 least-privilege database grants are incomplete or overbroad.';
  END IF;
END
$verify$;
COMMIT;

SELECT
  'ENTERPRISE_MIGRATIONS_VERIFIED' AS state,
  count(*)::integer AS forced_rls_tables
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'solvex_enterprise'
  AND c.relname IN (
    'problem_submissions','problem_reviews','solution_jobs','solution_job_reviews',
    'solution_job_stage_evidence','worker_dispatch_nonces','solution_job_artifacts',
    'solution_job_verifications','verifier_attestation_nonces',
    'business_nodes','software_purchase_entitlements','business_node_messages','business_node_audit',
    'solution_job_integrity_assessments','solution_job_jit_candidates',
    'guest_test_grants','solution_job_customer_test_receipts',
    'guest_test_sessions','guest_test_runs','mmti_track_jobs','daisy_learning_bubbles','daisy_memory_indexes'
  )
  AND c.relrowsecurity
  AND c.relforcerowsecurity;

SELECT pg_advisory_unlock(74102026, 1);

DO $supporting_documents$
BEGIN
  IF NOT has_column_privilege(
       'solvex_enterprise_runtime',
       'solvex_enterprise.problem_supporting_documents',
       'solution_job_id',
       'UPDATE'
     )
     OR has_table_privilege(
       'solvex_enterprise_runtime',
       'solvex_enterprise.problem_supporting_documents',
       'UPDATE'
     )
     OR NOT has_table_privilege(
       'solvex_enterprise_worker',
       'solvex_enterprise.problem_supporting_documents',
       'SELECT'
     ) THEN
    RAISE EXCEPTION 'Supporting-document job association grants are missing or exceed least privilege.';
  END IF;
END
$supporting_documents$;

DO $mmti_grants$
BEGIN
  IF NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','INSERT')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','status','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.mmti_track_jobs','UPDATE')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','SELECT')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','lease_owner','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','lease_expires_at','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.mmti_track_jobs','UPDATE') THEN
    RAISE EXCEPTION 'MMTI queue role grants are missing or exceed the column-level allowlist.';
  END IF;
END
$mmti_grants$;

DO $mmti_customer_worker_policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname='solvex_enterprise' AND tablename='mmti_track_jobs'
       AND policyname='mmti_customer_dispatch_worker'
       AND roles = ARRAY['solvex_enterprise_worker']::name[]
       AND qual LIKE '%CUSTOMER_EXECUTION%'
       AND qual LIKE '%daisy-system%'
       AND with_check LIKE '%CUSTOMER_EXECUTION%'
       AND with_check LIKE '%daisy-system%'
  ) THEN
    RAISE EXCEPTION 'MMTAI customer dispatcher worker must have a worker-only, customer-only cross-tenant RLS policy.';
  END IF;
END
$mmti_customer_worker_policy$;

DO $mmtaI_policy_verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname='solvex_enterprise'
       AND tablename='mmti_track_jobs'
       AND policyname='mmti_track_jobs_tenant_isolation'
       AND roles = ARRAY['solvex_enterprise_runtime']::name[]
       AND cmd='ALL'
       AND qual LIKE '%app.tenant_id%'
       AND with_check LIKE '%app.tenant_id%'
  ) THEN
    RAISE EXCEPTION 'MMTAI runtime queue policy is missing or overbroad.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname='solvex_enterprise'
       AND tablename='mmti_track_jobs'
       AND policyname='mmti_customer_dispatch_worker'
       AND roles = ARRAY['solvex_enterprise_worker']::name[]
       AND cmd='ALL'
       AND qual LIKE '%CUSTOMER_EXECUTION%'
       AND qual LIKE '%daisy-system%'
       AND with_check LIKE '%CUSTOMER_EXECUTION%'
       AND with_check LIKE '%daisy-system%'
  ) THEN
    RAISE EXCEPTION 'MMTAI worker queue policy is missing or does not exclude recursive memory.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname='solvex_enterprise'
       AND tablename='mmti_track_jobs'
       AND roles @> ARRAY['public']::name[]
  ) THEN
    RAISE EXCEPTION 'MMTAI queue has a PUBLIC policy that could OR-bypass the track boundary.';
  END IF;
END
$mmtaI_policy_verify$;

DO $guest_runner_control_acl$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_privileges
     WHERE table_schema = 'solvex_enterprise'
       AND table_name IN ('guest_test_sessions', 'guest_test_runs')
       AND grantee IN (
         'solvex_enterprise_verifier',
         'solvex_enterprise_verifier_control',
         'solvex_enterprise_dispatch_control'
       )
  ) OR EXISTS (
    SELECT 1 FROM information_schema.column_privileges
     WHERE table_schema = 'solvex_enterprise'
       AND table_name IN ('guest_test_sessions', 'guest_test_runs')
       AND grantee IN (
         'solvex_enterprise_verifier',
         'solvex_enterprise_verifier_control',
         'solvex_enterprise_dispatch_control'
       )
  ) THEN
    RAISE EXCEPTION 'Verifier/control roles must not retain guest session/run table or column privileges.';
  END IF;

  -- Direct ACL checks above are not sufficient: PostgreSQL role memberships can
  -- confer effective privileges without appearing as grants to the grantee.
  IF EXISTS (
    SELECT 1
      FROM pg_roles root_role
      JOIN pg_roles inherited_role
        ON inherited_role.oid <> root_role.oid
     WHERE root_role.rolname IN (
       'solvex_enterprise_verifier',
       'solvex_enterprise_verifier_control',
       'solvex_enterprise_dispatch_control'
     )
       AND pg_has_role(root_role.oid, inherited_role.oid, 'USAGE')
  ) THEN
    RAISE EXCEPTION 'Verifier/control roles must not inherit privileges through PostgreSQL role membership.';
  END IF;

  IF NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_test_sessions','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_test_sessions','INSERT')
     OR NOT has_column_privilege('solvex_enterprise_runtime','solvex_enterprise.guest_test_sessions','runs_used','UPDATE')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.guest_test_sessions','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.guest_test_runs','SELECT')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.guest_test_runs','dispatch_nonce_sha256','UPDATE')
     OR NOT has_column_privilege('solvex_enterprise_worker','solvex_enterprise.guest_test_runs','receipt','UPDATE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.guest_test_runs','DELETE')
  THEN
    RAISE EXCEPTION 'Guest runtime/worker least-privilege contract is missing or overbroad.';
  END IF;
END
$guest_runner_control_acl$;

DO $marketplace_canonical_lifecycle$
BEGIN
  IF to_regclass('solvex_enterprise.marketplace_canonical_products') IS NULL
     OR to_regclass('solvex_enterprise.marketplace_canonical_product_versions') IS NULL
     OR to_regclass('solvex_enterprise.marketplace_lifecycle_events') IS NULL
     OR to_regclass('solvex_enterprise.marketplace_learning_records') IS NULL THEN
    RAISE EXCEPTION 'Canonical marketplace lifecycle tables are missing.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'solvex_enterprise'
      AND c.relname = 'marketplace_canonical_products'
      AND c.relrowsecurity
      AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Canonical marketplace products must force tenant row-level security.';
  END IF;
  IF has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.marketplace_canonical_product_versions','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.marketplace_canonical_product_versions','DELETE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.marketplace_canonical_products','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.marketplace_canonical_products','INSERT')
  THEN
    RAISE EXCEPTION 'Canonical marketplace lifecycle grants must stay least-privilege and append-only for versions.';
  END IF;
END
$marketplace_canonical_lifecycle$;

DO $irs_first_ledger$
BEGIN
  IF to_regclass('solvex_enterprise.irs_first_revenue_ledger') IS NULL
     OR to_regclass('solvex_enterprise.irs_first_remittance_queue') IS NULL
     OR to_regclass('solvex_enterprise.irs_first_period_true_ups') IS NULL THEN
    RAISE EXCEPTION 'IRS-First ledger tables are missing.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'solvex_enterprise'
      AND c.relname = 'irs_first_revenue_ledger'
      AND c.relrowsecurity
      AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'IRS-First ledger must force tenant row-level security.';
  END IF;
  IF has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.irs_first_revenue_ledger','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.irs_first_revenue_ledger','DELETE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.irs_first_revenue_ledger','INSERT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.irs_first_revenue_ledger','SELECT')
  THEN
    RAISE EXCEPTION 'IRS-First ledger runtime grants must stay append-only.';
  END IF;
  IF to_regclass('solvex_enterprise.irs_first_banking_capital_ledger') IS NULL THEN
    RAISE EXCEPTION 'IRS-First banking capital ledger table is missing.';
  END IF;
  IF has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.irs_first_banking_capital_ledger','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.irs_first_banking_capital_ledger','DELETE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.irs_first_banking_capital_ledger','INSERT')
  THEN
    RAISE EXCEPTION 'Banking capital ledger runtime grants must stay append-only.';
  END IF;
END
$irs_first_ledger$;

DO $stage22_lease_contract$
BEGIN
  IF to_regclass('solvex_enterprise.stage22_products') IS NULL
     OR to_regclass('solvex_enterprise.migration_ledger') IS NULL THEN
    RAISE EXCEPTION '0041/0042 tables missing.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='solvex_enterprise' AND c.relname='stage22_products'
      AND c.relrowsecurity AND c.relforcerowsecurity) THEN
    RAISE EXCEPTION 'stage22_products must force RLS.';
  END IF;
  IF to_regclass('solvex_enterprise.stage22_products_job_source_unique') IS NULL THEN
    RAISE EXCEPTION '0043 unique index missing.';
  END IF;
  IF NOT has_table_privilege('solvex_enterprise_worker','solvex_enterprise.stage22_products','UPDATE')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.stage22_products','UPDATE') THEN
    RAISE EXCEPTION '0043/0046 stage22 grants missing (0041 re-run revocation not repaired).';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema='solvex_enterprise' AND table_name='solution_jobs'
         AND column_name IN ('last_heartbeat_at','lease_owner','lease_expires_at','lease_fencing_token')) <> 4 THEN
    RAISE EXCEPTION '0044/0045 heartbeat/lease columns missing.';
  END IF;
  IF to_regprocedure('solvex_enterprise.reap_expired_solution_jobs(integer)') IS NULL
     OR to_regprocedure('solvex_enterprise.list_stage22_reconcile_candidates(integer)') IS NULL THEN
    RAISE EXCEPTION '0045 reaper/reconciler functions missing.';
  END IF;
END
$stage22_lease_contract$;

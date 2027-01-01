-- Phase 2 live-production reconciliation (2027-01-01). Owner/Todd decision
-- required before applying: (a) SOLVEX_OWNER bypass removal below,
-- (b) Stage 6 correction backfill scope. Do NOT re-run earlier migrations;
-- this file only adds tracking/correction structures and tightens policy.
-- Receipts are never deleted or rewritten: corrections supersede by reference.

-- 1) Migration ledger (no history table existed; two distinct 0007 files).
CREATE TABLE IF NOT EXISTS solvex_enterprise.migration_ledger (
  migration_name TEXT PRIMARY KEY,
  sha256 TEXT CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  applied_at TIMESTAMPTZ,
  applied_by TEXT,
  evidence TEXT NOT NULL DEFAULT 'UNVERIFIED_BACKFILL_REQUIRED'
    CHECK (evidence IN ('APPLIED_OBSERVED','UNVERIFIED_BACKFILL_REQUIRED','APPLIED_BY_RUNNER')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE solvex_enterprise.migration_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.migration_ledger FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migration_ledger_deny_all ON solvex_enterprise.migration_ledger;
-- Default-deny: no tenant policy. Only the migration owner/runner touches it.
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.migration_ledger
  FROM PUBLIC, solvex_enterprise_runtime, solvex_enterprise_worker,
       solvex_enterprise_verifier, solvex_enterprise_dispatch_control,
       solvex_enterprise_verifier_control;

-- 2) Stage 6 superseding-evidence corrections. Live: 86 PASSED Stage 6
-- receipts with sandbox_started=false are not sandbox proof. Original
-- receipts stay immutable; a correction row supersedes their claim scope.
CREATE TABLE IF NOT EXISTS solvex_enterprise.stage_evidence_corrections (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  stage_number INTEGER NOT NULL CHECK (stage_number BETWEEN 1 AND 21),
  original_status TEXT NOT NULL,
  corrected_claim TEXT NOT NULL CHECK (char_length(corrected_claim) BETWEEN 1 AND 2000),
  correction_reason TEXT NOT NULL CHECK (char_length(correction_reason) BETWEEN 1 AND 2000),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence) = 'object'),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT stage_evidence_corrections_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT stage_evidence_corrections_unique
    UNIQUE (tenant_id, solution_job_id, stage_number, corrected_claim)
);
ALTER TABLE solvex_enterprise.stage_evidence_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.stage_evidence_corrections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stage_evidence_corrections_tenant_isolation
  ON solvex_enterprise.stage_evidence_corrections;
CREATE POLICY stage_evidence_corrections_tenant_isolation
  ON solvex_enterprise.stage_evidence_corrections
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.stage_evidence_corrections
  FROM PUBLIC, solvex_enterprise_worker, solvex_enterprise_verifier,
       solvex_enterprise_dispatch_control, solvex_enterprise_verifier_control;
GRANT SELECT, INSERT ON TABLE solvex_enterprise.stage_evidence_corrections
  TO solvex_enterprise_runtime;

-- Backfill (idempotent): mark every Stage 6 PASSED receipt whose evidence
-- says sandbox_started=false as superseded-not-sandbox-proof.
INSERT INTO solvex_enterprise.stage_evidence_corrections
  (id, tenant_id, solution_job_id, stage_number, original_status,
   corrected_claim, correction_reason, evidence, created_by)
SELECT gen_random_uuid(), s.tenant_id, s.solution_job_id, 6, s.status,
  'NOT_SANDBOX_PROOF',
  'Stage 6 PASSED with sandbox_started=false; no digest-pinned sandbox image was configured. Receipt preserved; claim scope corrected, stage must re-run with real sandbox to pass.',
  jsonb_build_object('sandbox_started', false, 'mode', s.customer_evidence -> 'mode'),
  'migration-0042'
FROM solvex_enterprise.solution_job_stage_evidence s
WHERE s.stage_number = 6 AND s.status = 'PASSED'
  AND (s.customer_evidence -> 'sandbox_started') = 'false'::jsonb
ON CONFLICT (tenant_id, solution_job_id, stage_number, corrected_claim) DO NOTHING;

-- 3) Remove SOLVEX_OWNER magic-tenant RLS bypass from the 4 marketplace
-- tables (0035). Tenant isolation becomes tenant-only. IRS ledger tables
-- (0034/0036) keep their owner-tenant model: their rows ARE SOLVEX_OWNER
-- tenant rows, a different design; scoping those is a separate decision.
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'marketplace_canonical_products',
    'marketplace_canonical_product_versions',
    'marketplace_lifecycle_events',
    'marketplace_learning_records'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      table_name || '_tenant_isolation', table_name);
  END LOOP;
END $$;

-- 4) Worker completion writes: code updates only column-granted fields
-- (solution_jobs: status/worker_id/worker_profile/source_sha256/started_at/
-- finished_at; stage_evidence: status/duration_ms/source_sha256/
-- customer_evidence/reason/recorded_at). Table-level UPDATE=false in live
-- checks is expected under column grants. Reassert exactly those grants so
-- a drifted live ACL cannot silently block completion; grant nothing more.
GRANT UPDATE (status, worker_id, worker_profile, source_sha256, started_at, finished_at)
  ON solvex_enterprise.solution_jobs TO solvex_enterprise_worker;
GRANT UPDATE (status, duration_ms, source_sha256, customer_evidence, reason, recorded_at)
  ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_worker;

-- Stage 14 correction backfill: PASSED rows without attestation evidence.
INSERT INTO solvex_enterprise.stage_evidence_corrections
  (id, tenant_id, solution_job_id, stage_number, original_status,
   corrected_claim, correction_reason, evidence, created_by)
SELECT gen_random_uuid(), s.tenant_id, s.solution_job_id, 14, s.status,
  'NOT_INDEPENDENT_ATTESTATION_PROOF',
  'Stage 14 PASSED on first-party engine evidence with no independent verifier attestation ID; solution_job_verifications has no corresponding attestation. Receipt preserved; claim scope corrected.',
  jsonb_build_object('independent_attestation_present', false),
  'migration-0042'
FROM solvex_enterprise.solution_job_stage_evidence s
WHERE s.stage_number = 14 AND s.status = 'PASSED'
  AND NOT (s.customer_evidence ? 'independent_attestation_id')
ON CONFLICT (tenant_id, solution_job_id, stage_number, corrected_claim) DO NOTHING;

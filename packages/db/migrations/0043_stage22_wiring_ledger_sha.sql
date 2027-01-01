-- Phase 3 Stage 22 E2E wiring (2027-01-01).
-- Root cause fixed in code: buildStage22ProductForCompletedJob had no call
-- sites, so no stage22_products row was ever created in production.
-- This migration only adds what the wiring needs. It does NOT fabricate
-- Stage 6 sandbox receipts or Stage 14 attestations: jobs without them get
-- an honest BLOCKED product record from the completion path.
-- Apply BEFORE deploying the Phase 3 code: the upserts target the unique
-- index created here and BLOCKED rows use the relaxed checks below.

-- 1) BLOCKED/FAILED records: product type may be undetermined (generation
-- never ran) and availability is NOT_AVAILABLE (nothing to open/download).
ALTER TABLE solvex_enterprise.stage22_products
  DROP CONSTRAINT IF EXISTS stage22_products_product_type_check;
ALTER TABLE solvex_enterprise.stage22_products
  ADD CONSTRAINT stage22_products_product_type_check CHECK (product_type IN
    ('web_app','api_service','mobile_app','data_pipeline','automation',
     'cli_tool','scientific_tool','undetermined'));
ALTER TABLE solvex_enterprise.stage22_products
  DROP CONSTRAINT IF EXISTS stage22_products_availability_check;
ALTER TABLE solvex_enterprise.stage22_products
  ADD CONSTRAINT stage22_products_availability_check CHECK (availability IN
    ('GENERATED_VERIFIED_LOCAL','HOSTED','RELEASED','NOT_AVAILABLE'));

-- 2) Idempotency: exactly one Stage 22 record per tenant/job/source.
-- Retries upsert this row; a BLOCKED row upgrades to PASSED in place.
-- Fails closed if duplicate rows already exist (none observed in prod).
CREATE UNIQUE INDEX IF NOT EXISTS stage22_products_job_source_unique
  ON solvex_enterprise.stage22_products (tenant_id, solution_job_id, source_sha256);

-- 3) Completion-path grants. Runtime already has SELECT, INSERT (0041);
-- upsert-upgrade needs UPDATE. The isolated worker records BLOCKED/PASSED
-- from its signed-dispatch completion path, tenant RLS still applies.
GRANT UPDATE ON TABLE solvex_enterprise.stage22_products
  TO solvex_enterprise_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE solvex_enterprise.stage22_products
  TO solvex_enterprise_worker;

-- 4) Ledger rows for 0041/0042/0043 if the runner did not record them.
-- SHA-256 values are populated by scripts/backfill_migration_ledger_sha.ts
-- from the repository files (fail-closed on mismatch); a migration cannot
-- contain its own hash. Existing rows (prod: APPLIED_BY_RUNNER, sha NULL)
-- are left untouched here.
INSERT INTO solvex_enterprise.migration_ledger (migration_name, evidence)
VALUES
  ('0041_stage22_products.sql', 'UNVERIFIED_BACKFILL_REQUIRED'),
  ('0042_stage6_corrections_owner_bypass_migration_ledger.sql', 'UNVERIFIED_BACKFILL_REQUIRED'),
  ('0043_stage22_wiring_ledger_sha.sql', 'UNVERIFIED_BACKFILL_REQUIRED')
ON CONFLICT (migration_name) DO NOTHING;

-- Stage 22: Verified Product Synthesis, Build, Runtime Validation & Delivery.
-- Distinct from the 21-stage receipt table (stage_number 1..21 contract is
-- preserved). A product row exists only after build + runtime test +
-- independent verification + artifact store/readback. Publication, purchase
-- and deployment remain separate authorizations (release_authorization
-- defaults NOT_AUTHORIZED).
CREATE TABLE IF NOT EXISTS solvex_enterprise.stage22_products (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  problem_id UUID NOT NULL,
  product_id TEXT NOT NULL CHECK (char_length(product_id) BETWEEN 1 AND 128),
  product_type TEXT NOT NULL CHECK (product_type IN
    ('web_app','api_service','mobile_app','data_pipeline','automation','cli_tool','scientific_tool')),
  status TEXT NOT NULL CHECK (status IN ('PASSED','BLOCKED','FAILED')),
  availability TEXT NOT NULL DEFAULT 'GENERATED_VERIFIED_LOCAL'
    CHECK (availability IN ('GENERATED_VERIFIED_LOCAL','HOSTED','RELEASED')),
  release_authorization TEXT NOT NULL DEFAULT 'NOT_AUTHORIZED'
    CHECK (release_authorization IN ('AUTHORIZED','NOT_AUTHORIZED','PENDING')),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  artifact_sha256 TEXT CHECK (artifact_sha256 IS NULL OR artifact_sha256 ~ '^[a-f0-9]{64}$'),
  bundle_sha256 TEXT CHECK (bundle_sha256 IS NULL OR bundle_sha256 ~ '^[a-f0-9]{64}$'),
  object_key TEXT CHECK (object_key IS NULL OR char_length(object_key) BETWEEN 1 AND 512),
  storage_profile TEXT CHECK (storage_profile IS NULL OR char_length(storage_profile) BETWEEN 1 AND 128),
  size_bytes INTEGER CHECK (size_bytes IS NULL OR size_bytes BETWEEN 1 AND 41943040),
  manifest JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(manifest) = 'object'),
  provenance JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(provenance) = 'object'),
  sbom JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(sbom) = 'object'),
  independent_verification JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(independent_verification) = 'object'),
  functional_tests JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(functional_tests) = 'array'),
  security_tests JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(security_tests) = 'array'),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT stage22_products_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT stage22_products_tenant_product_unique UNIQUE (tenant_id, product_id),
  CONSTRAINT stage22_products_passed_requires_artifact CHECK (
    status <> 'PASSED' OR (artifact_sha256 IS NOT NULL AND bundle_sha256 IS NOT NULL
      AND object_key IS NOT NULL AND size_bytes IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS stage22_products_job_idx
  ON solvex_enterprise.stage22_products (tenant_id, solution_job_id, created_at);
ALTER TABLE solvex_enterprise.stage22_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.stage22_products FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stage22_products_tenant_isolation
  ON solvex_enterprise.stage22_products;
CREATE POLICY stage22_products_tenant_isolation
  ON solvex_enterprise.stage22_products
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.stage22_products
  FROM PUBLIC,
       solvex_enterprise_runtime,
       solvex_enterprise_worker,
       solvex_enterprise_verifier,
       solvex_enterprise_dispatch_control,
       solvex_enterprise_verifier_control;
GRANT SELECT, INSERT ON TABLE solvex_enterprise.stage22_products
  TO solvex_enterprise_runtime;

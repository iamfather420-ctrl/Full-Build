-- Additive canonical marketplace lifecycle persistence.
-- Never auto-applied. Does not publish products, invent prices, or authorize execution.
-- Apply only after reviewed enterprise migrations and explicit owner authorization.

CREATE TABLE IF NOT EXISTS solvex_enterprise.marketplace_canonical_products (
  product_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 120),
  job_id TEXT NOT NULL CHECK (char_length(job_id) BETWEEN 1 AND 120),
  slug TEXT NOT NULL CHECK (char_length(slug) BETWEEN 1 AND 80),
  candidate_id TEXT,
  state TEXT NOT NULL CHECK (state IN (
    'GENERATED',
    'INDEPENDENTLY_VERIFIED',
    'TERMINAL_VERIFIABLE',
    'PRICE_COMPUTED_AWAITING_POLICY_APPROVAL',
    'AWAITING_LICENSE_POLICY',
    'ELIGIBLE',
    'PUBLISHED',
    'WITHDRAWN',
    'FAILED'
  )),
  current_version INTEGER NOT NULL CHECK (current_version >= 1),
  artifact_sha256 TEXT NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  listed_price_cents BIGINT CHECK (listed_price_cents IS NULL OR listed_price_cents >= 0),
  currency TEXT CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  license_class TEXT,
  publication_blocked_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  record_json JSONB NOT NULL CHECK (jsonb_typeof(record_json) = 'object'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marketplace_canonical_products_one_per_job UNIQUE (tenant_id, job_id),
  CONSTRAINT marketplace_canonical_products_slug_unique UNIQUE (slug),
  CONSTRAINT marketplace_canonical_products_tenant_product UNIQUE (tenant_id, product_id)
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.marketplace_canonical_product_versions (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 120),
  product_id UUID NOT NULL,
  job_id TEXT NOT NULL CHECK (char_length(job_id) BETWEEN 1 AND 120),
  version INTEGER NOT NULL CHECK (version >= 1),
  artifact_sha256 TEXT NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  state TEXT NOT NULL,
  artifact_bytes BYTEA NOT NULL,
  provenance JSONB NOT NULL CHECK (jsonb_typeof(provenance) = 'object'),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marketplace_canonical_versions_unique UNIQUE (tenant_id, product_id, version),
  CONSTRAINT marketplace_canonical_versions_digest_unique UNIQUE (tenant_id, product_id, artifact_sha256),
  CONSTRAINT marketplace_canonical_versions_product_fk
    FOREIGN KEY (tenant_id, product_id)
    REFERENCES solvex_enterprise.marketplace_canonical_products (tenant_id, product_id)
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.marketplace_lifecycle_events (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 120),
  product_id UUID NOT NULL,
  job_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (char_length(event_type) BETWEEN 1 AND 80),
  artifact_sha256 TEXT CHECK (artifact_sha256 IS NULL OR artifact_sha256 ~ '^[a-f0-9]{64}$'),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.marketplace_learning_records (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 120),
  job_id TEXT NOT NULL,
  artifact_sha256 TEXT NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  stage TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('FAILED', 'BLOCKED')),
  diagnostics JSONB NOT NULL DEFAULT '[]'::jsonb,
  remaining_limitations JSONB NOT NULL DEFAULT '[]'::jsonb,
  next_improvement_opportunities JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_sha256 TEXT NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS marketplace_canonical_products_published_idx
  ON solvex_enterprise.marketplace_canonical_products (updated_at DESC)
  WHERE state = 'PUBLISHED';
CREATE INDEX IF NOT EXISTS marketplace_canonical_versions_product_idx
  ON solvex_enterprise.marketplace_canonical_product_versions (tenant_id, product_id, version);
CREATE INDEX IF NOT EXISTS marketplace_lifecycle_events_product_idx
  ON solvex_enterprise.marketplace_lifecycle_events (tenant_id, product_id, recorded_at);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'marketplace_canonical_products',
    'marketplace_canonical_product_versions',
    'marketplace_lifecycle_events',
    'marketplace_learning_records'
  ] LOOP
    EXECUTE format('ALTER TABLE solvex_enterprise.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE solvex_enterprise.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true) OR current_setting(''app.tenant_id'', true) = ''SOLVEX_OWNER'') WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true) OR current_setting(''app.tenant_id'', true) = ''SOLVEX_OWNER'')',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;

  REVOKE ALL ON solvex_enterprise.marketplace_canonical_products FROM PUBLIC;
  REVOKE ALL ON solvex_enterprise.marketplace_canonical_product_versions FROM PUBLIC;
  REVOKE ALL ON solvex_enterprise.marketplace_lifecycle_events FROM PUBLIC;
  REVOKE ALL ON solvex_enterprise.marketplace_learning_records FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.marketplace_canonical_products TO solvex_enterprise_runtime;
    GRANT UPDATE (
      state, current_version, artifact_sha256, source_sha256, listed_price_cents,
      currency, license_class, publication_blocked_reasons, record_json, updated_at, candidate_id
    ) ON solvex_enterprise.marketplace_canonical_products TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.marketplace_canonical_product_versions TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.marketplace_lifecycle_events TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.marketplace_learning_records TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    REVOKE ALL ON solvex_enterprise.marketplace_canonical_products FROM solvex_enterprise_worker;
    REVOKE ALL ON solvex_enterprise.marketplace_canonical_product_versions FROM solvex_enterprise_worker;
    REVOKE ALL ON solvex_enterprise.marketplace_lifecycle_events FROM solvex_enterprise_worker;
    REVOKE ALL ON solvex_enterprise.marketplace_learning_records FROM solvex_enterprise_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    REVOKE ALL ON solvex_enterprise.marketplace_canonical_products FROM solvex_enterprise_verifier;
    REVOKE ALL ON solvex_enterprise.marketplace_canonical_product_versions FROM solvex_enterprise_verifier;
    REVOKE ALL ON solvex_enterprise.marketplace_lifecycle_events FROM solvex_enterprise_verifier;
    REVOKE ALL ON solvex_enterprise.marketplace_learning_records FROM solvex_enterprise_verifier;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION solvex_enterprise.read_canonical_published_marketplace_catalog()
RETURNS TABLE (
  product_id UUID,
  slug TEXT,
  name TEXT,
  description TEXT,
  category TEXT,
  platform TEXT,
  price_cents BIGINT,
  currency TEXT,
  artifact_sha256 TEXT,
  evidence_sha256 TEXT,
  verified BOOLEAN,
  availability TEXT,
  job_id TEXT,
  version INTEGER,
  updated_at TIMESTAMPTZ,
  record_json JSONB
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
  SELECT p.product_id,
         p.slug,
         coalesce(p.record_json->'artifact'->>'displayName', ''),
         coalesce(p.record_json->'artifact'->>'description', ''),
         coalesce(p.record_json->'artifact'->>'category', ''),
         coalesce(p.record_json->'artifact'->>'platform', ''),
         p.listed_price_cents,
         p.currency,
         p.artifact_sha256,
         coalesce(p.record_json->'verdict'->>'evidenceSha256', ''),
         coalesce((p.record_json->'verdict'->>'verdict') = 'VERIFIED', false),
         'available',
         p.job_id,
         p.current_version,
         p.updated_at,
         p.record_json
    FROM solvex_enterprise.marketplace_canonical_products p
   WHERE p.state = 'PUBLISHED'
     AND coalesce((p.record_json->'verdict'->>'verdict') = 'VERIFIED', false)
     AND p.listed_price_cents IS NOT NULL
     AND p.license_class IS NOT NULL
   ORDER BY p.updated_at DESC, p.product_id
$$;

ALTER FUNCTION solvex_enterprise.read_canonical_published_marketplace_catalog() OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.read_canonical_published_marketplace_catalog() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.read_canonical_published_marketplace_catalog()
  TO solvex_enterprise_runtime;

CREATE OR REPLACE FUNCTION solvex_enterprise.read_canonical_marketplace_product(p_product_id TEXT)
RETURNS TABLE (
  product_id UUID,
  slug TEXT,
  record_json JSONB
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
  SELECT p.product_id, p.slug, p.record_json
    FROM solvex_enterprise.marketplace_canonical_products p
   WHERE p.state = 'PUBLISHED'
     AND coalesce((p.record_json->'verdict'->>'verdict') = 'VERIFIED', false)
     AND (p.product_id::text = p_product_id OR p.slug = p_product_id)
   LIMIT 1
$$;

ALTER FUNCTION solvex_enterprise.read_canonical_marketplace_product(TEXT) OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.read_canonical_marketplace_product(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.read_canonical_marketplace_product(TEXT)
  TO solvex_enterprise_runtime;

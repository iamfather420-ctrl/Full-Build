-- Durable, tenant-partitioned Daisy Learning Bubbles in the existing SOLVEX Neon database.
-- Additive migration. No existing customer data is rewritten and no memory capture is enabled by this migration.
CREATE TABLE IF NOT EXISTS solvex_enterprise.daisy_learning_bubbles (
  bubble_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 160),
  source_id TEXT NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 180),
  source_type TEXT NOT NULL CHECK (char_length(source_type) BETWEEN 1 AND 120),
  version INTEGER NOT NULL CHECK (version >= 1),
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 100000),
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  captured_content_sha256 TEXT NOT NULL CHECK (captured_content_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_refs)='array'),
  verification TEXT NOT NULL CHECK (verification IN ('UNREVIEWED','PENDING','VERIFIED','REJECTED','CONFLICTED')),
  license_status TEXT NOT NULL CHECK (license_status IN ('UNKNOWN','AUTHORIZED','RESTRICTED','PROHIBITED')),
  training_eligibility TEXT NOT NULL DEFAULT 'INELIGIBLE' CHECK (training_eligibility='INELIGIBLE'),
  paradox_ids JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(paradox_ids)='array'),
  node_ids JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(node_ids)='array'),
  tether_ids JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tether_ids)='array'),
  context JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(context)='object'),
  history JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(history)='array'),
  captured_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, source_id),
  UNIQUE (tenant_id, bubble_id)
);
CREATE INDEX IF NOT EXISTS daisy_learning_bubbles_tenant_updated_idx
  ON solvex_enterprise.daisy_learning_bubbles (tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS daisy_learning_bubbles_search_idx
  ON solvex_enterprise.daisy_learning_bubbles USING GIN (to_tsvector('simple', content));
REVOKE ALL ON solvex_enterprise.daisy_learning_bubbles FROM PUBLIC;
ALTER TABLE solvex_enterprise.daisy_learning_bubbles ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.daisy_learning_bubbles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daisy_learning_bubbles_tenant_isolation ON solvex_enterprise.daisy_learning_bubbles;
CREATE POLICY daisy_learning_bubbles_tenant_isolation ON solvex_enterprise.daisy_learning_bubbles
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='solvex_enterprise_runtime') THEN
    GRANT SELECT, INSERT ON solvex_enterprise.daisy_learning_bubbles TO solvex_enterprise_runtime;
    GRANT UPDATE (bubble_id, version, content, content_sha256, source_sha256, captured_content_sha256,
      evidence_refs, verification, license_status, training_eligibility, paradox_ids, node_ids, tether_ids,
      context, history, captured_at, updated_at)
      ON solvex_enterprise.daisy_learning_bubbles TO solvex_enterprise_runtime;
  END IF;
END $$;

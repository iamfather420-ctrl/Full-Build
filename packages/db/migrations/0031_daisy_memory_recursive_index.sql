-- Durable, Daisy-system-only derived index for MMTAI recursive processing.
-- Numbered after the current mainline migration 0030; this does not enable the worker.
CREATE TABLE IF NOT EXISTS solvex_enterprise.daisy_memory_indexes (
  tenant_id TEXT PRIMARY KEY CHECK (tenant_id = 'daisy-system'),
  index_sha256 TEXT NOT NULL CHECK (index_sha256 ~ '^[a-f0-9]{64}$'),
  index_payload JSONB NOT NULL
    CHECK (jsonb_typeof(index_payload) = 'object' AND octet_length(index_payload::text) <= 10485760),
  record_count INTEGER NOT NULL CHECK (record_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

REVOKE ALL ON solvex_enterprise.daisy_memory_indexes FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.daisy_memory_indexes FROM
  solvex_enterprise_runtime,
  solvex_enterprise_worker,
  solvex_enterprise_verifier,
  solvex_enterprise_dispatch_control,
  solvex_enterprise_verifier_control;
ALTER TABLE solvex_enterprise.daisy_memory_indexes ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.daisy_memory_indexes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daisy_memory_indexes_tenant_isolation
  ON solvex_enterprise.daisy_memory_indexes;
CREATE POLICY daisy_memory_indexes_tenant_isolation
  ON solvex_enterprise.daisy_memory_indexes
  FOR ALL TO solvex_enterprise_runtime
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT
  ON solvex_enterprise.daisy_memory_indexes
  TO solvex_enterprise_runtime;
GRANT UPDATE (index_sha256, index_payload, record_count, updated_at)
  ON solvex_enterprise.daisy_memory_indexes
  TO solvex_enterprise_runtime;

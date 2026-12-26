-- Private, tenant-scoped customer intake attachments. Bytes remain in PostgreSQL
-- behind forced RLS; no public object URLs or caller-selected storage keys exist.
CREATE TABLE IF NOT EXISTS solvex_enterprise.problem_attachments (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  problem_id UUID NOT NULL,
  uploaded_by TEXT NOT NULL,
  file_name TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 180),
  content_type TEXT NOT NULL CHECK (content_type IN ('application/pdf','image/png','image/jpeg','text/plain','application/json')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 524288),
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  content BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT problem_attachments_tenant_problem_fk
    FOREIGN KEY (tenant_id, problem_id)
    REFERENCES solvex_enterprise.problem_submissions (tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT problem_attachments_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT problem_attachments_content_size_check CHECK (octet_length(content) = size_bytes)
);
CREATE INDEX IF NOT EXISTS problem_attachments_problem_idx
  ON solvex_enterprise.problem_attachments (tenant_id, problem_id, created_at);
ALTER TABLE solvex_enterprise.problem_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.problem_attachments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS problem_attachments_tenant_isolation ON solvex_enterprise.problem_attachments;
CREATE POLICY problem_attachments_tenant_isolation ON solvex_enterprise.problem_attachments
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
REVOKE ALL ON solvex_enterprise.problem_attachments FROM PUBLIC;

-- The legacy default ACL may grant every new enterprise table to service roles.
-- Reset this table explicitly before applying its narrow runtime/worker contract.
DO $acl$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY[
    'solvex_enterprise_runtime',
    'solvex_enterprise_worker',
    'solvex_enterprise_verifier',
    'solvex_enterprise_dispatch_control',
    'solvex_enterprise_verifier_control'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON solvex_enterprise.problem_attachments FROM %I',
        role_name
      );
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT SELECT, INSERT ON solvex_enterprise.problem_attachments TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    GRANT SELECT ON solvex_enterprise.problem_attachments TO solvex_enterprise_worker;
  END IF;
END $acl$;

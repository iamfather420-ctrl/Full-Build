-- Short-lived opaque sessions for pre-purchase customers. No account, user, or
-- Neon Auth identity is created. Problems, jobs, artifacts, and test receipts
-- continue to use the existing enterprise tables and pipeline.
CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_workspace_sessions (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  token_sha256 CHAR(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked')),
  submission_count INTEGER NOT NULL DEFAULT 0 CHECK (submission_count BETWEEN 0 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT guest_workspace_sessions_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_workspace_sessions_guest_tenant CHECK (tenant_id ~ '^guest:[0-9a-f-]{36}$'),
  CONSTRAINT guest_workspace_sessions_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS guest_workspace_sessions_expiry_idx
  ON solvex_enterprise.guest_workspace_sessions (expires_at);

ALTER TABLE solvex_enterprise.guest_workspace_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.guest_workspace_sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS guest_workspace_sessions_tenant_isolation
  ON solvex_enterprise.guest_workspace_sessions;
CREATE POLICY guest_workspace_sessions_tenant_isolation
  ON solvex_enterprise.guest_workspace_sessions
  FOR ALL
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_runtime'
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    REVOKE UPDATE ON solvex_enterprise.guest_workspace_sessions FROM solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_workspace_sessions TO solvex_enterprise_runtime;
    GRANT UPDATE (status, submission_count, last_seen_at)
      ON solvex_enterprise.guest_workspace_sessions TO solvex_enterprise_runtime;
  END IF;
END $$;

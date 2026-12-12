-- Anonymous marketplace trial isolation.
-- Additive only: no production data is changed until this migration is explicitly applied.
-- Guest trials use server-issued, short-lived identities with a unique guest tenant_id.
-- The browser never supplies or chooses tenant_id; the API derives it from a verified
-- signed guest-session token, then sets app.tenant_id inside the database transaction.

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_test_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  product_id TEXT NOT NULL CHECK (char_length(product_id) BETWEEN 1 AND 160),
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  token_hash BYTEA NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','expired','revoked','consumed')),
  max_runs INTEGER NOT NULL DEFAULT 3 CHECK (max_runs BETWEEN 1 AND 20),
  runs_used INTEGER NOT NULL DEFAULT 0 CHECK (runs_used >= 0 AND runs_used <= max_runs),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT guest_test_sessions_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_test_sessions_guest_tenant CHECK (tenant_id LIKE 'guest:%'),
  CONSTRAINT guest_test_sessions_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS guest_test_sessions_expiry_idx
  ON solvex_enterprise.guest_test_sessions (expires_at);

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_test_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  session_id UUID NOT NULL,
  product_id TEXT NOT NULL CHECK (char_length(product_id) BETWEEN 1 AND 160),
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','succeeded','failed','blocked','expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  receipt JSONB CHECK (receipt IS NULL OR jsonb_typeof(receipt) = 'object'),
  CONSTRAINT guest_test_runs_session_fk
    FOREIGN KEY (tenant_id, session_id)
    REFERENCES solvex_enterprise.guest_test_sessions (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS guest_test_runs_tenant_session_created_idx
  ON solvex_enterprise.guest_test_runs (tenant_id, session_id, created_at DESC);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['guest_test_sessions','guest_test_runs'] LOOP
    EXECUTE format('ALTER TABLE solvex_enterprise.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE solvex_enterprise.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = 'solvex_enterprise_runtime'
         AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'solvex_enterprise_runtime must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
    END IF;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_test_sessions TO solvex_enterprise_runtime;
    GRANT UPDATE (status, runs_used, revoked_at)
      ON solvex_enterprise.guest_test_sessions TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_test_runs TO solvex_enterprise_runtime;
    GRANT UPDATE (status, started_at, finished_at, receipt)
      ON solvex_enterprise.guest_test_runs TO solvex_enterprise_runtime;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = 'solvex_enterprise_worker'
         AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'solvex_enterprise_worker must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
    END IF;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_worker;
    GRANT SELECT ON solvex_enterprise.guest_test_runs TO solvex_enterprise_worker;
    GRANT UPDATE (status, started_at, finished_at, receipt)
      ON solvex_enterprise.guest_test_runs TO solvex_enterprise_worker;
  END IF;
END $$;

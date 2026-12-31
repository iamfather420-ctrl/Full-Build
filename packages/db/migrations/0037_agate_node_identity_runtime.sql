-- Dedicated AGATE identity runtime role and replay-protected 380-byte node headers.
-- The enterprise login assumes this NOLOGIN role only inside AGATE transactions.
BEGIN;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_agate_runtime') THEN
    CREATE ROLE solvex_agate_runtime NOLOGIN NOBYPASSRLS;
  END IF;
END;
$role$;

-- The enterprise login may explicitly SET ROLE for AGATE transactions, but must
-- never inherit AGATE privileges implicitly. PostgreSQL 16+ records these
-- membership capabilities separately; keep SET enabled and INHERIT disabled.
GRANT solvex_agate_runtime TO solvex_enterprise_runtime
  WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;

CREATE SCHEMA IF NOT EXISTS agate;

CREATE TABLE IF NOT EXISTS agate.agate_node_identities (
  tenant_id TEXT NOT NULL,
  node_id TEXT NOT NULL CHECK (node_id ~ '^NODE-[0-9]{2,6}$'),
  company_name TEXT NOT NULL,
  solution_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  wrapped_key_iv CHAR(24) NOT NULL,
  wrapped_key_tag CHAR(32) NOT NULL,
  wrapped_key_ciphertext TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, node_id),
  UNIQUE (tenant_id, key_id)
);

CREATE TABLE IF NOT EXISTS agate.agate_node_nonces (
  tenant_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  nonce CHAR(32) NOT NULL CHECK (nonce ~ '^[a-f0-9]{32}$'),
  header_timestamp TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, node_id, nonce),
  FOREIGN KEY (tenant_id, node_id)
    REFERENCES agate.agate_node_identities (tenant_id, node_id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS agate_node_nonces_consumed_at_idx
  ON agate.agate_node_nonces (tenant_id, consumed_at DESC);

ALTER TABLE agate.agate_node_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE agate.agate_node_identities FORCE ROW LEVEL SECURITY;
ALTER TABLE agate.agate_node_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE agate.agate_node_nonces FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agate_node_identities_tenant_isolation ON agate.agate_node_identities;
CREATE POLICY agate_node_identities_tenant_isolation
  ON agate.agate_node_identities FOR ALL
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS agate_node_nonces_tenant_isolation ON agate.agate_node_nonces;
CREATE POLICY agate_node_nonces_tenant_isolation
  ON agate.agate_node_nonces FOR ALL
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

GRANT USAGE ON SCHEMA agate TO solvex_agate_runtime;
GRANT SELECT, INSERT, UPDATE ON agate.agate_node_identities TO solvex_agate_runtime;
GRANT SELECT, INSERT ON agate.agate_node_nonces TO solvex_agate_runtime;

COMMIT;

-- AGATE per-business/per-computer identity, wrapped node keys, and durable replay protection.
-- Apply manually to the existing SolveX Neon branch after review; application code never runs DDL.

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

ALTER TABLE public.agate_node_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agate_node_identities FORCE ROW LEVEL SECURITY;
ALTER TABLE public.agate_node_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agate_node_nonces FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND schemaname='agate' AND tablename='agate_node_identities' AND policyname='agate_node_identities_tenant_isolation') THEN
    CREATE POLICY agate_node_identities_tenant_isolation
      ON agate.agate_node_identities FOR ALL
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND schemaname='agate' AND tablename='agate_node_nonces' AND policyname='agate_node_nonces_tenant_isolation') THEN
    CREATE POLICY agate_node_nonces_tenant_isolation
      ON public.agate_node_nonces FOR ALL
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END
$$;

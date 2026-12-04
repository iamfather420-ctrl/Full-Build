-- SOLVEX business-owned five-node entitlement and enrollment control plane.
-- Apply only after reviewing the enterprise DB role and verifying RLS on a disposable Neon branch.
BEGIN;
CREATE TABLE IF NOT EXISTS solvex_enterprise.business_nodes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  node_number integer NOT NULL CHECK (node_number BETWEEN 1 AND 5),
  state text NOT NULL CHECK (state IN ('AVAILABLE','INVITED','ACTIVE','REVOKED')),
  created_by text NOT NULL,
  assigned_email varchar(254),
  invite_token_hash char(64),
  invite_expires_at timestamptz,
  invited_at timestamptz,
  device_id varchar(200),
  device_label varchar(120),
  public_key_pem text,
  public_key_sha256 char(64),
  activated_at timestamptz,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,node_number),
  UNIQUE(invite_token_hash),
  CHECK ((state <> 'ACTIVE') OR (device_id IS NOT NULL AND public_key_pem IS NOT NULL AND public_key_sha256 IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS business_nodes_tenant_state_idx ON solvex_enterprise.business_nodes(tenant_id,state);
CREATE INDEX IF NOT EXISTS business_nodes_invite_expiry_idx ON solvex_enterprise.business_nodes(invite_expires_at) WHERE invite_token_hash IS NOT NULL;
ALTER TABLE solvex_enterprise.business_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.business_nodes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS business_nodes_tenant_isolation ON solvex_enterprise.business_nodes;
CREATE POLICY business_nodes_tenant_isolation ON solvex_enterprise.business_nodes
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
COMMIT;

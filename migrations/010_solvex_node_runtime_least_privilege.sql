-- Narrow the five-node runtime's write surface to the exact columns used by
-- enrollment, activation, revocation, heartbeat, entitlement claim, and inbox delivery.
-- Preserve tenant RLS; do not grant table-wide UPDATE on any mesh table.
BEGIN;

DO $$
DECLARE
  grant_row RECORD;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_runtime'
       AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
       AND NOT rolcreaterole
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must be provisioned as a restricted runtime role';
  END IF;

  FOR grant_row IN
    SELECT table_name, column_name
      FROM information_schema.column_privileges
     WHERE grantee = 'solvex_enterprise_runtime'
       AND table_schema = 'solvex_enterprise'
       AND privilege_type = 'UPDATE'
       AND table_name IN (
         'business_nodes',
         'software_purchase_entitlements',
         'business_node_messages'
       )
  LOOP
    EXECUTE format(
      'REVOKE UPDATE (%I) ON TABLE %I.%I FROM %I',
      grant_row.column_name,
      'solvex_enterprise',
      grant_row.table_name,
      'solvex_enterprise_runtime'
    );
  END LOOP;
END $$;

REVOKE UPDATE ON TABLE solvex_enterprise.business_nodes
  FROM solvex_enterprise_runtime;
REVOKE UPDATE ON TABLE solvex_enterprise.software_purchase_entitlements
  FROM solvex_enterprise_runtime;
REVOKE UPDATE ON TABLE solvex_enterprise.business_node_messages
  FROM solvex_enterprise_runtime;

GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;

-- Node lifecycle: tenant and node identity columns remain immutable.
GRANT UPDATE (
  state,
  assigned_email,
  invite_token_hash,
  invite_expires_at,
  invited_at,
  device_id,
  device_label,
  public_key_pem,
  public_key_sha256,
  activated_at,
  last_seen_at,
  last_heartbeat_sha256,
  revoked_at,
  updated_at
) ON TABLE solvex_enterprise.business_nodes
  TO solvex_enterprise_runtime;

-- The only mutable purchase-entitlement field is the atomic issuance claim.
GRANT UPDATE (nodes_issued)
  ON TABLE solvex_enterprise.software_purchase_entitlements
  TO solvex_enterprise_runtime;

-- Inbox delivery may set only the delivery timestamp; message contents,
-- sender, recipient, tenant, signature, and message identity stay immutable.
GRANT UPDATE (delivered_at)
  ON TABLE solvex_enterprise.business_node_messages
  TO solvex_enterprise_runtime;

COMMIT;

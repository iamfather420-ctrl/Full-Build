-- Close the legacy schema default-privilege grant that gave every enterprise
-- service role full CRUD on newly created tables. Then grant only the exact
-- business-node operations required by the runtime role.
BEGIN;

DO $verify$
DECLARE
  owner_role TEXT;
  service_roles TEXT;
BEGIN
  SELECT pg_get_userbyid(c.relowner)
    INTO owner_role
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'solvex_enterprise'
     AND c.relname = 'business_nodes';

  IF owner_role IS NULL THEN
    RAISE EXCEPTION 'business_nodes owner is required to repair enterprise default privileges';
  END IF;

  SELECT string_agg(format('%I', rolname), ', ' ORDER BY rolname)
    INTO service_roles
    FROM pg_roles
   WHERE rolname IN (
     'solvex_enterprise_runtime',
     'solvex_enterprise_worker',
     'solvex_enterprise_verifier',
     'solvex_enterprise_dispatch_control',
     'solvex_enterprise_verifier_control'
   );

  IF service_roles IS NULL THEN
    RAISE EXCEPTION 'enterprise service roles are required to repair default privileges';
  END IF;

  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA solvex_enterprise REVOKE ALL ON TABLES FROM %s',
    owner_role,
    service_roles
  );
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA solvex_enterprise REVOKE ALL ON SEQUENCES FROM %s',
    owner_role,
    service_roles
  );
END
$verify$;

-- None of the worker, verifier, or control-plane roles needs direct access to
-- the business-node mesh tables. The runtime gets read/insert plus column-level
-- updates only.
REVOKE ALL PRIVILEGES ON TABLE
  solvex_enterprise.business_nodes,
  solvex_enterprise.software_purchase_entitlements,
  solvex_enterprise.business_node_messages,
  solvex_enterprise.business_node_audit,
  solvex_enterprise.solution_job_integrity_assessments
FROM
  solvex_enterprise_runtime,
  solvex_enterprise_worker,
  solvex_enterprise_verifier,
  solvex_enterprise_dispatch_control,
  solvex_enterprise_verifier_control;

REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA solvex_enterprise
FROM
  solvex_enterprise_runtime,
  solvex_enterprise_worker,
  solvex_enterprise_verifier,
  solvex_enterprise_dispatch_control,
  solvex_enterprise_verifier_control;

GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;

GRANT SELECT, INSERT ON TABLE
  solvex_enterprise.business_nodes,
  solvex_enterprise.software_purchase_entitlements,
  solvex_enterprise.business_node_messages,
  solvex_enterprise.business_node_audit,
  solvex_enterprise.solution_job_integrity_assessments
TO solvex_enterprise_runtime;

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

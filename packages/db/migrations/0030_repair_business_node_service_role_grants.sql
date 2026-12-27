-- Repair the production business-node mesh role grants.
-- The verified migration chain already defines this least-privilege contract,
-- but production still has table-wide CRUD grants for every service role.
-- Only the tenant-scoped runtime may operate the mesh tables, and only with
-- the explicit column-level updates required by the runtime implementation.
BEGIN;

ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA solvex_enterprise
  REVOKE ALL ON TABLES FROM
    solvex_enterprise_runtime,
    solvex_enterprise_worker,
    solvex_enterprise_verifier,
    solvex_enterprise_dispatch_control,
    solvex_enterprise_verifier_control;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA solvex_enterprise
  REVOKE ALL ON SEQUENCES FROM
    solvex_enterprise_runtime,
    solvex_enterprise_worker,
    solvex_enterprise_verifier,
    solvex_enterprise_dispatch_control,
    solvex_enterprise_verifier_control;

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

GRANT UPDATE (
  state, assigned_email, invite_token_hash, invite_expires_at, invited_at,
  device_id, device_label, public_key_pem, public_key_sha256, activated_at,
  last_seen_at, last_heartbeat_sha256, revoked_at, updated_at
) ON TABLE solvex_enterprise.business_nodes TO solvex_enterprise_runtime;

GRANT UPDATE (nodes_issued)
  ON TABLE solvex_enterprise.software_purchase_entitlements
  TO solvex_enterprise_runtime;

GRANT UPDATE (delivered_at)
  ON TABLE solvex_enterprise.business_node_messages
  TO solvex_enterprise_runtime;

COMMIT;

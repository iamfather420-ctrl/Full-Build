-- Store the external verifier's provenance for each verified five-node purchase.
BEGIN;
ALTER TABLE solvex_enterprise.software_purchase_entitlements
  ADD COLUMN IF NOT EXISTS verification_source varchar(80),
  ADD COLUMN IF NOT EXISTS verification_evidence_sha256 char(64),
  ADD COLUMN IF NOT EXISTS verified_by varchar(200);

CREATE INDEX IF NOT EXISTS software_purchase_entitlements_verified_idx
  ON solvex_enterprise.software_purchase_entitlements(tenant_id, verified_at)
  WHERE status = 'VERIFIED' AND nodes_issued = false;

CREATE OR REPLACE FUNCTION solvex_enterprise.record_verified_software_purchase(
  p_tenant_id uuid, p_purchase_id text, p_verification_source text,
  p_evidence_sha256 char(64), p_verified_by text, p_event_sha256 char(64)
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, solvex_enterprise, public
AS $function$
BEGIN
  IF current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id::text THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_MISMATCH';
  END IF;
  INSERT INTO solvex_enterprise.software_purchase_entitlements(
    id, tenant_id, purchase_id, status, nodes_allowed, nodes_issued, verified_at,
    verification_source, verification_evidence_sha256, verified_by
  ) VALUES (
    gen_random_uuid(), p_tenant_id, p_purchase_id, 'VERIFIED', 5, false, now(),
    p_verification_source, p_evidence_sha256, p_verified_by
  ) ON CONFLICT (tenant_id, purchase_id) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM solvex_enterprise.append_business_node_audit(
    p_tenant_id, 'PURCHASE_ENTITLEMENT_VERIFIED', p_event_sha256
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION solvex_enterprise.claim_business_node_purchase(
  p_tenant_id uuid, p_purchase_id text, p_event_sha256 char(64)
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, solvex_enterprise, public
AS $function$
BEGIN
  IF current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id::text THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_MISMATCH';
  END IF;
  UPDATE solvex_enterprise.software_purchase_entitlements
    SET nodes_issued = true
    WHERE tenant_id = p_tenant_id AND purchase_id = p_purchase_id
      AND status = 'VERIFIED' AND nodes_allowed = 5 AND nodes_issued = false;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM solvex_enterprise.append_business_node_audit(
    p_tenant_id, 'NODE_PACK_ISSUED', p_event_sha256
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION solvex_enterprise.record_business_node_message(
  p_tenant_id uuid, p_from_node integer, p_to_node integer, p_body text,
  p_body_sha256 char(64), p_signature text, p_event_sha256 char(64)
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, solvex_enterprise, public
AS $function$
BEGIN
  IF current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id::text THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_MISMATCH';
  END IF;
  INSERT INTO solvex_enterprise.business_node_messages(
    id, tenant_id, from_node, to_node, body, body_sha256, signature
  ) VALUES (
    gen_random_uuid(), p_tenant_id, p_from_node, p_to_node, p_body, p_body_sha256, p_signature
  );
  PERFORM solvex_enterprise.append_business_node_audit(
    p_tenant_id, 'NODE_MESSAGE_ACCEPTED', p_event_sha256
  );
  RETURN true;
END;
$function$;


-- Least-privilege runtime grants. This role is verified non-owner and NOBYPASSRLS.
GRANT SELECT, INSERT, UPDATE ON solvex_enterprise.business_nodes TO solvex_enterprise_runtime;
GRANT SELECT, INSERT, UPDATE ON solvex_enterprise.software_purchase_entitlements TO solvex_enterprise_runtime;
GRANT SELECT, INSERT ON solvex_enterprise.business_node_messages TO solvex_enterprise_runtime;
GRANT SELECT, INSERT ON solvex_enterprise.business_node_audit TO solvex_enterprise_runtime;
GRANT EXECUTE ON FUNCTION solvex_enterprise.append_business_node_audit(uuid, text, char) TO solvex_enterprise_runtime;
GRANT EXECUTE ON FUNCTION solvex_enterprise.record_verified_software_purchase(uuid, text, text, char, text, char) TO solvex_enterprise_runtime;
GRANT EXECUTE ON FUNCTION solvex_enterprise.claim_business_node_purchase(uuid, text, char) TO solvex_enterprise_runtime;
GRANT EXECUTE ON FUNCTION solvex_enterprise.record_business_node_message(uuid, integer, integer, text, char, text, char) TO solvex_enterprise_runtime;

COMMIT;

-- Variable, company-bound AGATE node entitlements.
-- Existing five-node rows remain intact; new verified purchases may grant 1..999999 nodes.
BEGIN;

ALTER TABLE solvex_enterprise.business_nodes
  ADD COLUMN IF NOT EXISTS company_name varchar(80),
  ADD COLUMN IF NOT EXISTS solution_id varchar(40);

ALTER TABLE solvex_enterprise.software_purchase_entitlements
  ADD COLUMN IF NOT EXISTS company_name varchar(80),
  ADD COLUMN IF NOT EXISTS solution_id varchar(40);

ALTER TABLE solvex_enterprise.business_nodes
  DROP CONSTRAINT IF EXISTS business_nodes_node_number_check;
ALTER TABLE solvex_enterprise.business_nodes
  ADD CONSTRAINT business_nodes_node_number_range
  CHECK (node_number BETWEEN 1 AND 999999);

ALTER TABLE solvex_enterprise.software_purchase_entitlements
  DROP CONSTRAINT IF EXISTS software_purchase_entitlements_nodes_allowed_check;
ALTER TABLE solvex_enterprise.software_purchase_entitlements
  ADD CONSTRAINT software_purchase_entitlements_nodes_allowed_range
  CHECK (nodes_allowed BETWEEN 1 AND 999999);

ALTER TABLE solvex_enterprise.business_node_messages
  DROP CONSTRAINT IF EXISTS business_node_messages_from_node_check;
ALTER TABLE solvex_enterprise.business_node_messages
  DROP CONSTRAINT IF EXISTS business_node_messages_to_node_check;
ALTER TABLE solvex_enterprise.business_node_messages
  ADD CONSTRAINT business_node_messages_from_node_range CHECK (from_node BETWEEN 1 AND 999999),
  ADD CONSTRAINT business_node_messages_to_node_range CHECK (to_node BETWEEN 1 AND 999999);

DROP FUNCTION IF EXISTS solvex_enterprise.record_verified_software_purchase(uuid, text, text, char, text, char);

CREATE OR REPLACE FUNCTION solvex_enterprise.record_verified_software_purchase(
  p_tenant_id uuid,
  p_purchase_id text,
  p_company_name text,
  p_solution_id text,
  p_nodes_allowed integer,
  p_verification_source text,
  p_evidence_sha256 char(64),
  p_verified_by text,
  p_event_sha256 char(64)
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
  IF p_company_name IS NULL OR p_company_name !~ '^[A-Za-z0-9][A-Za-z0-9 .,&''()_+-]{0,79}$' THEN
    RAISE EXCEPTION 'COMPANY_NAME_INVALID';
  END IF;
  IF p_solution_id IS NULL OR p_solution_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$' THEN
    RAISE EXCEPTION 'SOLUTION_ID_INVALID';
  END IF;
  IF p_nodes_allowed IS NULL OR p_nodes_allowed < 1 OR p_nodes_allowed > 999999 THEN
    RAISE EXCEPTION 'NODE_ENTITLEMENT_COUNT_INVALID';
  END IF;
  IF p_evidence_sha256 !~ '^[a-f0-9]{64}$' OR p_event_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'PURCHASE_EVIDENCE_DIGEST_INVALID';
  END IF;

  INSERT INTO solvex_enterprise.software_purchase_entitlements(
    id, tenant_id, purchase_id, status, nodes_allowed, nodes_issued, verified_at,
    verification_source, verification_evidence_sha256, verified_by, company_name, solution_id
  ) VALUES (
    gen_random_uuid(), p_tenant_id, p_purchase_id, 'VERIFIED', p_nodes_allowed, false, now(),
    p_verification_source, p_evidence_sha256, p_verified_by, p_company_name, p_solution_id
  ) ON CONFLICT (tenant_id, purchase_id) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM solvex_enterprise.append_business_node_audit(
    p_tenant_id, 'PURCHASE_ENTITLEMENT_VERIFIED', p_event_sha256
  );
  RETURN true;
END;
$function$;

GRANT EXECUTE ON FUNCTION solvex_enterprise.record_verified_software_purchase(
  uuid, text, text, text, integer, text, char, text, char
) TO solvex_enterprise_runtime;

COMMIT;

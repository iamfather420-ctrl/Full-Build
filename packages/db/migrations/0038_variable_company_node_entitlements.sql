-- Variable, company-bound AGATE node entitlements.
-- Adds the canonical database contract consumed by business-node-mesh.ts.
-- This migration is reviewed separately and is not auto-applied to production.
BEGIN;

ALTER TABLE solvex_enterprise.business_nodes
  ADD COLUMN IF NOT EXISTS company_name varchar(80),
  ADD COLUMN IF NOT EXISTS solution_id varchar(40);

ALTER TABLE solvex_enterprise.software_purchase_entitlements
  ADD COLUMN IF NOT EXISTS company_name varchar(80),
  ADD COLUMN IF NOT EXISTS solution_id varchar(40);

CREATE INDEX IF NOT EXISTS business_nodes_company_solution_idx
  ON solvex_enterprise.business_nodes (tenant_id, company_name, solution_id, node_number)
  WHERE company_name IS NOT NULL AND solution_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS software_purchase_entitlements_company_solution_idx
  ON solvex_enterprise.software_purchase_entitlements (tenant_id, company_name, solution_id, verified_at)
  WHERE company_name IS NOT NULL AND solution_id IS NOT NULL;

ALTER TABLE solvex_enterprise.business_nodes
  DROP CONSTRAINT IF EXISTS business_nodes_node_number_check;
ALTER TABLE solvex_enterprise.business_nodes
  DROP CONSTRAINT IF EXISTS business_nodes_node_number_range;
ALTER TABLE solvex_enterprise.business_nodes
  ADD CONSTRAINT business_nodes_node_number_range
  CHECK (node_number BETWEEN 1 AND 999999);

ALTER TABLE solvex_enterprise.software_purchase_entitlements
  DROP CONSTRAINT IF EXISTS software_purchase_entitlements_nodes_allowed_check;
ALTER TABLE solvex_enterprise.software_purchase_entitlements
  DROP CONSTRAINT IF EXISTS software_purchase_entitlements_nodes_allowed_range;
ALTER TABLE solvex_enterprise.software_purchase_entitlements
  ADD CONSTRAINT software_purchase_entitlements_nodes_allowed_range
  CHECK (nodes_allowed BETWEEN 1 AND 999999);

ALTER TABLE solvex_enterprise.business_node_messages
  DROP CONSTRAINT IF EXISTS business_node_messages_from_node_check;
ALTER TABLE solvex_enterprise.business_node_messages
  DROP CONSTRAINT IF EXISTS business_node_messages_to_node_check;
ALTER TABLE solvex_enterprise.business_node_messages
  DROP CONSTRAINT IF EXISTS business_node_messages_from_node_range;
ALTER TABLE solvex_enterprise.business_node_messages
  DROP CONSTRAINT IF EXISTS business_node_messages_to_node_range;
ALTER TABLE solvex_enterprise.business_node_messages
  ADD CONSTRAINT business_node_messages_from_node_range CHECK (from_node BETWEEN 1 AND 999999),
  ADD CONSTRAINT business_node_messages_to_node_range CHECK (to_node BETWEEN 1 AND 999999);

-- Replace the five-node purchase recorder with a company/solution-bound,
-- independently verified purchase contract.
DROP FUNCTION IF EXISTS solvex_enterprise.record_verified_software_purchase(
  uuid, text, text, char, text, char
);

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
  IF p_purchase_id IS NULL OR char_length(p_purchase_id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'PURCHASE_ID_INVALID';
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
  IF p_verification_source IS NULL OR p_verification_source !~ '^[a-zA-Z0-9._:-]{1,80}$'
     OR p_verified_by IS NULL OR char_length(p_verified_by) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'PURCHASE_VERIFICATION_PROVENANCE_INVALID';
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

REVOKE ALL ON FUNCTION solvex_enterprise.record_verified_software_purchase(
  uuid, text, text, text, integer, text, char, text, char
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.record_verified_software_purchase(
  uuid, text, text, text, integer, text, char, text, char
) TO solvex_enterprise_runtime;

-- One-time, tenant-serialized issuance. The entitlement is claimed and every
-- node row is inserted in the same transaction; partial packs cannot commit.
CREATE OR REPLACE FUNCTION solvex_enterprise.claim_business_node_purchase_with_range(
  p_tenant_id uuid,
  p_purchase_id text,
  p_event_sha256 char(64)
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, solvex_enterprise, public
AS $function$
DECLARE
  entitlement record;
  first_node integer;
BEGIN
  IF current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id::text THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_MISMATCH';
  END IF;
  IF p_event_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'NODE_ISSUANCE_EVENT_DIGEST_INVALID';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant_id::text, 0));
  SELECT nodes_allowed, company_name, solution_id
    INTO entitlement
    FROM solvex_enterprise.software_purchase_entitlements
    WHERE tenant_id = p_tenant_id
      AND purchase_id = p_purchase_id
      AND status = 'VERIFIED'
      AND nodes_issued = false
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF entitlement.company_name IS NULL OR entitlement.solution_id IS NULL THEN
    RAISE EXCEPTION 'PURCHASE_ENTITLEMENT_COMPANY_OR_SOLUTION_BINDING_MISSING';
  END IF;

  SELECT COALESCE(MAX(node_number), 0) + 1
    INTO first_node
    FROM solvex_enterprise.business_nodes
    WHERE tenant_id = p_tenant_id;
  IF first_node + entitlement.nodes_allowed - 1 > 999999 THEN
    RAISE EXCEPTION 'NODE_NUMBER_CAPACITY_EXCEEDED';
  END IF;

  INSERT INTO solvex_enterprise.business_nodes(
    id, tenant_id, node_number, company_name, solution_id, state, created_by
  )
  SELECT gen_random_uuid(), p_tenant_id, first_node + n - 1,
    entitlement.company_name, entitlement.solution_id, 'AVAILABLE',
    'marketplace-entitlement-issuer'
  FROM generate_series(1, entitlement.nodes_allowed) AS n;

  UPDATE solvex_enterprise.software_purchase_entitlements
    SET nodes_issued = true
    WHERE tenant_id = p_tenant_id
      AND purchase_id = p_purchase_id
      AND status = 'VERIFIED'
      AND nodes_issued = false;
  IF NOT FOUND THEN RAISE EXCEPTION 'NODE_ENTITLEMENT_CLAIM_RACE'; END IF;

  PERFORM solvex_enterprise.append_business_node_audit(
    p_tenant_id, 'NODE_PACK_ISSUED', p_event_sha256
  );
  RETURN first_node;
END;
$function$;

-- Keep the legacy boolean claim contract for older callers. The new API
-- consumes the exact first-node receipt from the range-returning function.
CREATE OR REPLACE FUNCTION solvex_enterprise.claim_business_node_purchase(
  p_tenant_id uuid,
  p_purchase_id text,
  p_event_sha256 char(64)
)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, solvex_enterprise, public
AS $function$
  SELECT solvex_enterprise.claim_business_node_purchase_with_range(
    p_tenant_id, p_purchase_id, p_event_sha256
  ) > 0
$function$;

REVOKE ALL ON FUNCTION solvex_enterprise.claim_business_node_purchase_with_range(uuid, text, char) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.claim_business_node_purchase_with_range(uuid, text, char)
  TO solvex_enterprise_runtime;
REVOKE ALL ON FUNCTION solvex_enterprise.claim_business_node_purchase(uuid, text, char) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.claim_business_node_purchase(uuid, text, char)
  TO solvex_enterprise_runtime;

COMMIT;

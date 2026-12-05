-- Serialize tenant audit appends and compute each record hash from the actual previous row.
-- Run as the migration owner; callers must use the restricted application role.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION solvex_enterprise.append_business_node_audit(
  p_tenant_id uuid,
  p_event_type text,
  p_event_sha256 char(64)
)
RETURNS TABLE(sequence bigint, previous_sha256 char(64), record_sha256 char(64))
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, solvex_enterprise, public
AS $function$
DECLARE
  v_previous char(64);
  v_sequence bigint;
  v_record char(64);
BEGIN
  IF current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id::text THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_MISMATCH';
  END IF;
  IF p_event_type IS NULL OR length(p_event_type) < 1 OR p_event_type !~ '^[A-Z0-9_]{1,80}$' THEN
    RAISE EXCEPTION 'INVALID_AUDIT_EVENT_TYPE';
  END IF;
  IF p_event_sha256 IS NULL OR p_event_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_AUDIT_EVENT_HASH';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_tenant_id::text)::bigint);
  SELECT a.sequence, a.record_sha256
    INTO v_sequence, v_previous
    FROM solvex_enterprise.business_node_audit a
    WHERE a.tenant_id = p_tenant_id
    ORDER BY a.sequence DESC
    LIMIT 1;

  v_sequence := COALESCE(v_sequence, 0) + 1;
  v_record := encode(
    public.digest(convert_to(COALESCE(v_previous::text, '') || E'\n' || p_event_sha256, 'UTF8'), 'sha256'),
    'hex'
  )::char(64);

  INSERT INTO solvex_enterprise.business_node_audit(
    id, tenant_id, sequence, event_type, event_sha256, previous_sha256, record_sha256
  ) VALUES (
    gen_random_uuid(), p_tenant_id, v_sequence, p_event_type, p_event_sha256, v_previous, v_record
  );

  RETURN QUERY SELECT v_sequence, v_previous, v_record;
END;
$function$;
COMMIT;

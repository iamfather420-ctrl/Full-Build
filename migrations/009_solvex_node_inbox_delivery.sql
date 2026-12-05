-- Durable tenant-scoped inbox delivery for signed five-node messages.
BEGIN;
ALTER TABLE solvex_enterprise.business_node_messages
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

ALTER TABLE solvex_enterprise.business_node_messages
  ADD COLUMN IF NOT EXISTS client_message_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS business_node_messages_client_id_uq
  ON solvex_enterprise.business_node_messages(tenant_id, client_message_id);

CREATE INDEX IF NOT EXISTS business_node_messages_inbox_idx
  ON solvex_enterprise.business_node_messages(tenant_id, to_node, accepted_at)
  WHERE delivered_at IS NULL;

DROP FUNCTION IF EXISTS solvex_enterprise.record_business_node_message(uuid, integer, integer, text, character, text, character);

CREATE OR REPLACE FUNCTION solvex_enterprise.record_business_node_message(
  p_tenant_id uuid, p_client_message_id uuid, p_issued_at timestamptz,
  p_from_node integer, p_to_node integer, p_body text,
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
  IF p_client_message_id IS NULL OR p_issued_at IS NULL OR
     abs(extract(epoch FROM (clock_timestamp() - p_issued_at))) > 60 THEN
    RAISE EXCEPTION 'MESSAGE_REQUEST_STALE_OR_INVALID';
  END IF;
  INSERT INTO solvex_enterprise.business_node_messages(
    id, tenant_id, client_message_id, from_node, to_node, body, body_sha256, signature
  ) VALUES (
    gen_random_uuid(), p_tenant_id, p_client_message_id, p_from_node, p_to_node, p_body, p_body_sha256, p_signature
  ) ON CONFLICT (tenant_id, client_message_id) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM solvex_enterprise.append_business_node_audit(
    p_tenant_id, 'NODE_MESSAGE_ACCEPTED', p_event_sha256
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION solvex_enterprise.deliver_business_node_inbox(
  p_tenant_id uuid,
  p_node_number integer
)
RETURNS TABLE(id uuid, from_node integer, body text, body_sha256 char(64), accepted_at timestamptz)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, solvex_enterprise, public
AS $function$
DECLARE
  v_messages jsonb;
  v_event_sha256 char(64);
BEGIN
  IF current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id::text THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_MISMATCH';
  END IF;
  IF p_node_number < 1 OR p_node_number > 5 THEN
    RAISE EXCEPTION 'INVALID_NODE_NUMBER';
  END IF;

  WITH pending AS MATERIALIZED (
    SELECT m.id
    FROM solvex_enterprise.business_node_messages m
    WHERE m.tenant_id = p_tenant_id AND m.to_node = p_node_number AND m.delivered_at IS NULL
    ORDER BY m.accepted_at
    LIMIT 50
    FOR UPDATE SKIP LOCKED
  ),
  delivered AS (
    UPDATE solvex_enterprise.business_node_messages m
      SET delivered_at = now()
      FROM pending p
      WHERE m.id = p.id AND m.tenant_id = p_tenant_id
      RETURNING m.id, m.from_node, m.body, m.body_sha256, m.accepted_at
  )
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object(
      'id', d.id,
      'from_node', d.from_node,
      'body', d.body,
      'body_sha256', d.body_sha256,
      'accepted_at', d.accepted_at
    ) ORDER BY d.accepted_at),
    '[]'::jsonb
  ) INTO v_messages
  FROM delivered d;

  IF jsonb_array_length(v_messages) > 0 THEN
    v_event_sha256 := encode(
      public.digest(convert_to('NODE_INBOX_DELIVERED' || E'\n' || v_messages::text, 'UTF8'), 'sha256'),
      'hex'
    )::char(64);
    PERFORM solvex_enterprise.append_business_node_audit(
      p_tenant_id, 'NODE_INBOX_DELIVERED', v_event_sha256
    );
  END IF;

  RETURN QUERY
    SELECT x.id, x.from_node, x.body, x.body_sha256, x.accepted_at
    FROM jsonb_to_recordset(v_messages) AS x(
      id uuid, from_node integer, body text, body_sha256 char(64), accepted_at timestamptz
    );
END;
$function$;

GRANT EXECUTE ON FUNCTION solvex_enterprise.record_business_node_message(uuid, uuid, timestamp with time zone, integer, integer, text, character, text, character)
  TO solvex_enterprise_runtime;
GRANT EXECUTE ON FUNCTION solvex_enterprise.deliver_business_node_inbox(uuid, integer)
  TO solvex_enterprise_runtime;
COMMIT;

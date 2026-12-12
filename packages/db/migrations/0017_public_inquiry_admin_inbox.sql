-- Owner-only business inquiry inbox and durable in-site notifications.
ALTER TABLE solvex_enterprise.public_business_inquiries
  ADD COLUMN IF NOT EXISTS admin_read_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS solvex_enterprise.public_inquiry_admin_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id uuid NOT NULL REFERENCES solvex_enterprise.public_business_inquiries(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'BUSINESS_INQUIRY_RECEIVED' CHECK (kind = 'BUSINESS_INQUIRY_RECEIVED'),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS public_inquiry_admin_notifications_created_idx
  ON solvex_enterprise.public_inquiry_admin_notifications(created_at DESC);
ALTER TABLE solvex_enterprise.public_inquiry_admin_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.public_inquiry_admin_notifications FORCE ROW LEVEL SECURITY;
REVOKE ALL ON solvex_enterprise.public_inquiry_admin_notifications FROM PUBLIC, solvex_enterprise_runtime, solvex_enterprise_worker;

CREATE OR REPLACE FUNCTION solvex_enterprise.notify_public_business_inquiry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
BEGIN
  INSERT INTO solvex_enterprise.public_inquiry_admin_notifications(inquiry_id)
  VALUES (NEW.id);
  RETURN NEW;
END;
$$;
ALTER FUNCTION solvex_enterprise.notify_public_business_inquiry() OWNER TO neondb_owner;
DROP TRIGGER IF EXISTS public_business_inquiry_notify_admin ON solvex_enterprise.public_business_inquiries;
CREATE TRIGGER public_business_inquiry_notify_admin
AFTER INSERT ON solvex_enterprise.public_business_inquiries
FOR EACH ROW EXECUTE FUNCTION solvex_enterprise.notify_public_business_inquiry();

CREATE OR REPLACE FUNCTION solvex_enterprise.admin_list_public_business_inquiries(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
  SELECT jsonb_build_object(
    'inquiries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id::text,
        'name', i.contact_name,
        'email', i.contact_email,
        'inquiryType', i.inquiry_type,
        'message', i.message,
        'status', i.status,
        'readAt', i.admin_read_at,
        'createdAt', i.created_at,
        'updatedAt', i.updated_at
      ) ORDER BY i.created_at DESC)
      FROM (
        SELECT * FROM solvex_enterprise.public_business_inquiries
        ORDER BY created_at DESC
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200)
      ) i
    ), '[]'::jsonb),
    'notifications', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', n.id::text,
        'inquiryId', n.inquiry_id::text,
        'kind', n.kind,
        'createdAt', n.created_at,
        'readAt', n.read_at,
        'name', i.contact_name,
        'inquiryType', i.inquiry_type
      ) ORDER BY n.created_at DESC)
      FROM (
        SELECT * FROM solvex_enterprise.public_inquiry_admin_notifications
        ORDER BY created_at DESC
        LIMIT 100
      ) n
      JOIN solvex_enterprise.public_business_inquiries i ON i.id = n.inquiry_id
    ), '[]'::jsonb),
    'unreadCount', (
      SELECT count(*)::integer
      FROM solvex_enterprise.public_inquiry_admin_notifications
      WHERE read_at IS NULL
    )
  );
$$;
ALTER FUNCTION solvex_enterprise.admin_list_public_business_inquiries(integer) OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.admin_list_public_business_inquiries(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.admin_list_public_business_inquiries(integer) TO solvex_enterprise_runtime;

CREATE OR REPLACE FUNCTION solvex_enterprise.admin_update_public_business_inquiry(
  p_id uuid,
  p_status text DEFAULT NULL,
  p_mark_read boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
DECLARE
  v_status text;
  v_read_at timestamptz;
BEGIN
  IF p_status IS NOT NULL AND p_status NOT IN ('NEW','REVIEWING','CLOSED','SPAM') THEN
    RAISE EXCEPTION 'INVALID_INQUIRY_STATUS';
  END IF;
  UPDATE solvex_enterprise.public_business_inquiries
     SET status = COALESCE(p_status, status),
         admin_read_at = CASE WHEN p_mark_read THEN COALESCE(admin_read_at, now()) ELSE admin_read_at END,
         updated_at = now()
   WHERE id = p_id
   RETURNING status, admin_read_at INTO v_status, v_read_at;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false, 'state', 'INQUIRY_NOT_FOUND');
  END IF;
  IF p_mark_read THEN
    UPDATE solvex_enterprise.public_inquiry_admin_notifications
       SET read_at = COALESCE(read_at, now())
     WHERE inquiry_id = p_id;
  END IF;
  RETURN jsonb_build_object('updated', true, 'status', v_status, 'readAt', v_read_at);
END;
$$;
ALTER FUNCTION solvex_enterprise.admin_update_public_business_inquiry(uuid,text,boolean) OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.admin_update_public_business_inquiry(uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.admin_update_public_business_inquiry(uuid,text,boolean) TO solvex_enterprise_runtime;

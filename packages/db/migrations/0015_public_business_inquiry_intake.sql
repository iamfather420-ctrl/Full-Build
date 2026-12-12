-- Public business inquiry intake: server-only write path, no public table access.
CREATE TABLE IF NOT EXISTS solvex_enterprise.public_business_inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_name text NOT NULL CHECK (char_length(contact_name) BETWEEN 2 AND 120),
  contact_email text NOT NULL CHECK (char_length(contact_email) BETWEEN 3 AND 254),
  inquiry_type text NOT NULL CHECK (inquiry_type IN (
    'General business inquiry', 'Partnership inquiry',
    'Commercial inquiry', 'Marketplace inquiry'
  )),
  message text NOT NULL CHECK (char_length(message) BETWEEN 15 AND 3000),
  source_origin text NOT NULL CHECK (source_origin IN ('https://uarefake.com','https://www.uarefake.com')),
  status text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','REVIEWING','CLOSED','SPAM')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.public_inquiry_rate_limits (
  email_sha256 text PRIMARY KEY CHECK (email_sha256 ~ '^[a-f0-9]{64}$'),
  last_submission_at timestamptz NOT NULL
);

ALTER TABLE solvex_enterprise.public_business_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.public_business_inquiries FORCE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.public_inquiry_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.public_inquiry_rate_limits FORCE ROW LEVEL SECURITY;

REVOKE ALL ON solvex_enterprise.public_business_inquiries FROM PUBLIC, solvex_enterprise_runtime, solvex_enterprise_worker;
REVOKE ALL ON solvex_enterprise.public_inquiry_rate_limits FROM PUBLIC, solvex_enterprise_runtime, solvex_enterprise_worker;

CREATE OR REPLACE FUNCTION solvex_enterprise.submit_public_business_inquiry(
  p_name text,
  p_email text,
  p_inquiry_type text,
  p_message text,
  p_source_origin text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
DECLARE
  v_email_hash text;
  v_allowed text;
  v_id uuid;
  v_created_at timestamptz;
BEGIN
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 2 AND 120
     OR p_email IS NULL OR char_length(btrim(p_email)) NOT BETWEEN 3 AND 254
     OR p_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'
     OR p_message IS NULL OR char_length(btrim(p_message)) NOT BETWEEN 15 AND 3000
     OR p_inquiry_type NOT IN ('General business inquiry','Partnership inquiry','Commercial inquiry','Marketplace inquiry')
     OR p_source_origin NOT IN ('https://uarefake.com','https://www.uarefake.com') THEN
    RAISE EXCEPTION 'INVALID_PUBLIC_INQUIRY';
  END IF;

  v_email_hash := encode(digest(lower(btrim(p_email)), 'sha256'), 'hex');
  INSERT INTO solvex_enterprise.public_inquiry_rate_limits(email_sha256,last_submission_at)
  VALUES (v_email_hash, now())
  ON CONFLICT (email_sha256) DO UPDATE
    SET last_submission_at = EXCLUDED.last_submission_at
    WHERE solvex_enterprise.public_inquiry_rate_limits.last_submission_at < now() - interval '60 seconds'
  RETURNING email_sha256 INTO v_allowed;

  IF v_allowed IS NULL THEN
    RETURN jsonb_build_object('accepted', false, 'state', 'RATE_LIMITED');
  END IF;

  INSERT INTO solvex_enterprise.public_business_inquiries
    (contact_name,contact_email,inquiry_type,message,source_origin)
  VALUES (btrim(p_name),lower(btrim(p_email)),p_inquiry_type,btrim(p_message),p_source_origin)
  RETURNING id,created_at INTO v_id,v_created_at;

  RETURN jsonb_build_object('accepted', true, 'inquiryId', v_id, 'receivedAt', v_created_at);
END;
$$;

ALTER FUNCTION solvex_enterprise.submit_public_business_inquiry(text,text,text,text,text) OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.submit_public_business_inquiry(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.submit_public_business_inquiry(text,text,text,text,text) TO solvex_enterprise_runtime;

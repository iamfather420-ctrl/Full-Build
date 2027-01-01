-- Add a distinct, auditable intake category for government procurement.
-- Existing inquiries and the existing restricted write path remain unchanged.
ALTER TABLE solvex_enterprise.public_business_inquiries
  DROP CONSTRAINT IF EXISTS public_business_inquiries_inquiry_type_check;

ALTER TABLE solvex_enterprise.public_business_inquiries
  ADD CONSTRAINT public_business_inquiries_inquiry_type_check
  CHECK (inquiry_type IN (
    'General business inquiry',
    'Partnership inquiry',
    'Commercial inquiry',
    'Marketplace inquiry',
    'Government procurement inquiry'
  ));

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
     OR p_inquiry_type NOT IN (
       'General business inquiry','Partnership inquiry','Commercial inquiry',
       'Marketplace inquiry','Government procurement inquiry'
     )
     OR p_source_origin NOT IN ('https://uarefake.com','https://www.uarefake.com') THEN
    RAISE EXCEPTION 'INVALID_PUBLIC_INQUIRY';
  END IF;

  v_email_hash := md5(lower(btrim(p_email)));
  INSERT INTO solvex_enterprise.public_inquiry_rate_limits(email_fingerprint,last_submission_at)
  VALUES (v_email_hash, now())
  ON CONFLICT (email_fingerprint) DO UPDATE
    SET last_submission_at = EXCLUDED.last_submission_at
    WHERE solvex_enterprise.public_inquiry_rate_limits.last_submission_at < now() - interval '60 seconds'
  RETURNING email_fingerprint INTO v_allowed;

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

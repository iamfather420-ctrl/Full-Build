-- SOLVEX runtime sessions and Neon Managed Auth tenant claims.
-- The Neon Auth organization UUID is the canonical SOLVEX tenant_id.
-- No users, organizations, memberships, or enterprise records are created here.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS solvex_auth;
CREATE SCHEMA IF NOT EXISTS solvex_auth_private;

CREATE TABLE IF NOT EXISTS solvex_auth.auth_sessions (
  sid varchar(64) PRIMARY KEY,
  sess jsonb NOT NULL,
  expire timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_expire_idx
  ON solvex_auth.auth_sessions(expire);

CREATE TABLE IF NOT EXISTS solvex_auth_private.auth_secrets (
  secret_name text PRIMARY KEY,
  secret_value text NOT NULL
);
INSERT INTO solvex_auth_private.auth_secrets(secret_name, secret_value)
VALUES ('SOLVEX_AUTH_SECRET', encode(public.gen_random_bytes(32), 'hex'))
ON CONFLICT (secret_name) DO NOTHING;

ALTER TABLE solvex_auth.auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_auth.auth_sessions FORCE ROW LEVEL SECURITY;
DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname='solvex_auth'
       AND tablename='auth_sessions'
       AND policyname='solvex_auth_session_sid'
  ) THEN
    CREATE POLICY solvex_auth_session_sid ON solvex_auth.auth_sessions
      USING (sid = current_setting('app.session_sid', true))
      WITH CHECK (sid = current_setting('app.session_sid', true));
  END IF;
END
$policy$;

CREATE OR REPLACE FUNCTION solvex_auth_private.issue_oidc_session_claim(
  p_subject text,
  p_email text
)
RETURNS TABLE (
  user_id text,
  email text,
  display_name text,
  tenant_id text,
  role text,
  signed_token text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, neon_auth, solvex_auth_private, public
AS $function$
DECLARE
  identity_row record;
  signing_secret text;
  issued_ms bigint;
  expires_ms bigint;
  claims jsonb;
  encoded_claims text;
  signature text;
  membership_count integer;
BEGIN
  IF coalesce(trim(p_subject), '') = '' OR coalesce(trim(p_email), '') = '' THEN
    RAISE EXCEPTION 'OIDC subject and email are required' USING ERRCODE = '28000';
  END IF;

  SELECT u.id::text AS user_id,
         u.email,
         u.name AS display_name,
         o.id::text AS tenant_id,
         CASE lower(m.role)
           WHEN 'owner' THEN 'OWNER'
           WHEN 'admin' THEN 'ADMIN'
           WHEN 'verifier' THEN 'VERIFIER'
           WHEN 'member' THEN 'CUSTOMER'
           ELSE NULL
         END AS role
    INTO identity_row
    FROM neon_auth."user" u
    JOIN neon_auth.member m ON m."userId" = u.id
    JOIN neon_auth.organization o ON o.id = m."organizationId"
   WHERE u.id::text = p_subject
     AND lower(u.email) = lower(p_email)
     AND u."emailVerified" = true
     AND coalesce(u.banned, false) = false
     AND lower(m.role) IN ('owner','admin','verifier','member')
   ORDER BY m."createdAt"
   LIMIT 2;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No verified Neon Auth user with an active organization membership exists' USING ERRCODE = '28000';
  END IF;

  SELECT count(*) INTO membership_count
    FROM neon_auth."user" u
    JOIN neon_auth.member m ON m."userId" = u.id
    JOIN neon_auth.organization o ON o.id = m."organizationId"
   WHERE u.id::text = p_subject
     AND lower(u.email) = lower(p_email)
     AND u."emailVerified" = true
     AND coalesce(u.banned, false) = false;
  IF membership_count <> 1 THEN
    RAISE EXCEPTION 'Neon Auth identity must resolve to exactly one active organization membership' USING ERRCODE = '28000';
  END IF;

  SELECT secret_value INTO signing_secret
    FROM solvex_auth_private.auth_secrets
   WHERE secret_name = 'SOLVEX_AUTH_SECRET';
  IF signing_secret IS NULL OR length(signing_secret) < 32 THEN
    RAISE EXCEPTION 'Tenant claim signing secret is unavailable' USING ERRCODE = '55000';
  END IF;

  issued_ms := floor(extract(epoch FROM clock_timestamp()) * 1000);
  expires_ms := issued_ms + 900000;
  claims := jsonb_build_object(
    'user_id', identity_row.user_id,
    'email', identity_row.email,
    'display_name', identity_row.display_name,
    'tenant_id', identity_row.tenant_id,
    'role', identity_row.role,
    'issued_at', issued_ms,
    'expires_at', expires_ms
  );
  encoded_claims := replace(encode(convert_to(claims::text, 'UTF8'), 'base64'), E'\n', '');
  signature := encode(public.hmac(convert_to(encoded_claims, 'UTF8'),
                                  convert_to(signing_secret, 'UTF8'), 'sha256'), 'hex');

  RETURN QUERY SELECT identity_row.user_id, identity_row.email,
    identity_row.display_name, identity_row.tenant_id, identity_row.role,
    encoded_claims || '.' || signature;
END
$function$;

CREATE OR REPLACE FUNCTION solvex_auth_private.current_claims()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, neon_auth, solvex_auth_private, public
AS $function$
DECLARE
  token text;
  encoded_claims text;
  supplied_signature text;
  signing_secret text;
  expected_signature text;
  claims jsonb;
  membership_count integer;
BEGIN
  token := current_setting('app.auth_token', true);
  IF token IS NULL OR length(token) > 8192 OR token !~ '^[A-Za-z0-9+/=]+\.[a-f0-9]{64}$' THEN
    RETURN NULL;
  END IF;

  encoded_claims := split_part(token, '.', 1);
  supplied_signature := split_part(token, '.', 2);
  SELECT secret_value INTO signing_secret
    FROM solvex_auth_private.auth_secrets
   WHERE secret_name = 'SOLVEX_AUTH_SECRET';
  IF signing_secret IS NULL OR length(signing_secret) < 32 THEN
    RETURN NULL;
  END IF;

  expected_signature := encode(public.hmac(convert_to(encoded_claims, 'UTF8'),
                                             convert_to(signing_secret, 'UTF8'), 'sha256'), 'hex');
  IF expected_signature <> supplied_signature THEN
    RETURN NULL;
  END IF;

  BEGIN
    claims := convert_from(decode(encoded_claims, 'base64'), 'UTF8')::jsonb;
    IF coalesce((claims->>'expires_at')::bigint, 0) <=
       floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint THEN
      RETURN NULL;
    END IF;
    IF coalesce((claims->>'issued_at')::bigint, 0) >
       floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint + 30000 OR
       coalesce((claims->>'expires_at')::bigint, 0) - coalesce((claims->>'issued_at')::bigint, 0) > 900000 THEN
      RETURN NULL;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;

  SELECT count(*) INTO membership_count
    FROM neon_auth."user" u
    JOIN neon_auth.member m ON m."userId" = u.id
    JOIN neon_auth.organization o ON o.id = m."organizationId"
   WHERE u.id::text = claims->>'user_id'
     AND lower(u.email) = lower(claims->>'email')
     AND u."emailVerified" = true
     AND coalesce(u.banned, false) = false;
  IF membership_count <> 1 THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM neon_auth."user" u
      JOIN neon_auth.member m ON m."userId" = u.id
      JOIN neon_auth.organization o ON o.id = m."organizationId"
     WHERE u.id::text = claims->>'user_id'
       AND lower(u.email) = lower(claims->>'email')
       AND u."emailVerified" = true
       AND coalesce(u.banned, false) = false
       AND o.id::text = claims->>'tenant_id'
       AND CASE lower(m.role)
             WHEN 'owner' THEN 'OWNER'
             WHEN 'admin' THEN 'ADMIN'
             WHEN 'verifier' THEN 'VERIFIER'
             WHEN 'member' THEN 'CUSTOMER'
             ELSE NULL
           END = claims->>'role'
  ) THEN
    RETURN NULL;
  END IF;
  RETURN claims;
END
$function$;

REVOKE ALL ON TABLE solvex_auth_private.auth_secrets FROM PUBLIC;
REVOKE ALL ON FUNCTION solvex_auth_private.issue_oidc_session_claim(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION solvex_auth_private.current_claims() FROM PUBLIC;

-- The runtime role is created separately with Neon least-privilege role provisioning.
GRANT USAGE ON SCHEMA solvex_auth TO solvex_auth_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE solvex_auth.auth_sessions TO solvex_auth_runtime;
GRANT USAGE ON SCHEMA solvex_auth_private TO solvex_auth_runtime;
GRANT EXECUTE ON FUNCTION solvex_auth_private.issue_oidc_session_claim(text,text) TO solvex_auth_runtime;
GRANT EXECUTE ON FUNCTION solvex_auth_private.current_claims() TO solvex_auth_runtime;

-- One-time guest dispatch nonce consumption through the Neon Auth Data API.
-- The browser's signed Neon Auth guest JWT determines the tenant; callers cannot
-- choose another tenant or write directly to this table.

CREATE TABLE IF NOT EXISTS solvex_guest_api.guest_dispatch_nonces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL
    CHECK (tenant_id LIKE 'guest:%' AND char_length(tenant_id) <= 128),
  nonce_hash CHAR(64) NOT NULL
    CHECK (nonce_hash ~ '^[a-f0-9]{64}$'),
  session_id UUID NOT NULL,
  run_id UUID NOT NULL,
  product_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL
    CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT guest_dispatch_nonce_unique UNIQUE (nonce_hash),
  CONSTRAINT guest_dispatch_nonce_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS guest_dispatch_nonce_tenant_created_idx
  ON solvex_guest_api.guest_dispatch_nonces (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS guest_dispatch_nonce_expiry_idx
  ON solvex_guest_api.guest_dispatch_nonces (expires_at);

ALTER TABLE solvex_guest_api.guest_dispatch_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_guest_api.guest_dispatch_nonces FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS guest_dispatch_nonces_tenant_isolation
  ON solvex_guest_api.guest_dispatch_nonces;
CREATE POLICY guest_dispatch_nonces_tenant_isolation
  ON solvex_guest_api.guest_dispatch_nonces
  FOR SELECT TO anonymous, solvex_guest_api_anon
  USING (
    tenant_id = COALESCE(
      NULLIF(current_setting('app.tenant_id', true), ''),
      'guest:' ||
      substr(md5((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb)->>'sub'), 1, 8) || '-' ||
      substr(md5((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb)->>'sub'), 9, 4) || '-' ||
      substr(md5((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb)->>'sub'), 13, 4) || '-' ||
      substr(md5((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb)->>'sub'), 17, 4) || '-' ||
      substr(md5((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb)->>'sub'), 21, 12)
    )
  );

REVOKE ALL PRIVILEGES ON TABLE solvex_guest_api.guest_dispatch_nonces
  FROM PUBLIC, anonymous, solvex_guest_api_anon;
GRANT USAGE ON SCHEMA solvex_guest_api TO anonymous, solvex_guest_api_anon;
GRANT SELECT ON solvex_guest_api.guest_dispatch_nonces
  TO anonymous, solvex_guest_api_anon;

CREATE OR REPLACE FUNCTION solvex_guest_api.consume_guest_dispatch_nonce(
  p_tenant_id TEXT,
  p_nonce_hash TEXT,
  p_session_id UUID,
  p_run_id UUID,
  p_product_id UUID,
  p_artifact_sha256 TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS TABLE(id UUID, tenant_id TEXT, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, solvex_guest_api, public
AS $function$
DECLARE
  claims JSONB;
  v_sub TEXT;
  v_exp BIGINT;
  v_tenant TEXT;
  v_id UUID;
BEGIN
  claims := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb;
  IF claims IS NULL THEN
    RAISE EXCEPTION 'missing_guest_claims' USING ERRCODE='42501';
  END IF;
  v_sub := claims->>'sub';
  IF v_sub IS NULL OR length(v_sub) < 8 OR length(v_sub) > 256 THEN
    RAISE EXCEPTION 'invalid_guest_subject' USING ERRCODE='42501';
  END IF;
  v_tenant := 'guest:' ||
    substr(md5(v_sub),1,8) || '-' ||
    substr(md5(v_sub),9,4) || '-' ||
    substr(md5(v_sub),13,4) || '-' ||
    substr(md5(v_sub),17,4) || '-' ||
    substr(md5(v_sub),21,12);
  IF p_tenant_id IS DISTINCT FROM v_tenant THEN
    RAISE EXCEPTION 'guest_tenant_binding_mismatch' USING ERRCODE='42501';
  END IF;
  IF p_nonce_hash IS NULL OR p_nonce_hash !~ '^[a-f0-9]{64}$'
     OR p_artifact_sha256 IS NULL OR p_artifact_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'guest_dispatch_digest_invalid' USING ERRCODE='22023';
  END IF;
  v_exp := (claims->>'exp')::bigint;
  IF v_exp IS NULL OR v_exp <= extract(epoch FROM clock_timestamp())::bigint
     OR p_expires_at <= clock_timestamp()
     OR p_expires_at > to_timestamp(v_exp)
     OR p_expires_at > clock_timestamp() + interval '120 seconds' THEN
    RAISE EXCEPTION 'guest_dispatch_expiry_invalid' USING ERRCODE='42501';
  END IF;

  DELETE FROM solvex_guest_api.guest_dispatch_nonces AS expired
   WHERE expired.expires_at < clock_timestamp() - interval '1 hour';

  INSERT INTO solvex_guest_api.guest_dispatch_nonces
    (tenant_id, nonce_hash, session_id, run_id, product_id, artifact_sha256, expires_at)
  VALUES
    (v_tenant, p_nonce_hash, p_session_id, p_run_id, p_product_id, p_artifact_sha256, p_expires_at)
  RETURNING guest_dispatch_nonces.id INTO v_id;

  RETURN QUERY SELECT v_id, v_tenant, p_expires_at;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'dispatch_nonce_replayed' USING ERRCODE='23505';
END;
$function$;

REVOKE ALL ON FUNCTION solvex_guest_api.consume_guest_dispatch_nonce(
  TEXT,TEXT,UUID,UUID,UUID,TEXT,TIMESTAMPTZ
) FROM PUBLIC, solvex_guest_api_anon;
GRANT EXECUTE ON FUNCTION solvex_guest_api.consume_guest_dispatch_nonce(
  TEXT,TEXT,UUID,UUID,UUID,TEXT,TIMESTAMPTZ
) TO anonymous;

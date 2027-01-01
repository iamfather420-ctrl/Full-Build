-- Customer-owned, job-bound pre-verification guest testing.
-- Additive only. This migration is never applied by repository code.

-- PostgreSQL requires an exact unique key for the tenant/job/artifact composite FK.
CREATE UNIQUE INDEX IF NOT EXISTS solution_job_artifacts_tenant_job_id_unique
  ON solvex_enterprise.solution_job_artifacts (tenant_id, solution_job_id, id);

CREATE TABLE IF NOT EXISTS solvex_enterprise.customer_guest_test_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  artifact_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  artifact_object_key TEXT NOT NULL CHECK (
    char_length(artifact_object_key) BETWEEN 1 AND 1024
    AND artifact_object_key !~ '(^/|(^|/)\\.\\.?(/|$))'
    AND position(chr(92) in artifact_object_key) = 0
  ),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  artifact_format TEXT NOT NULL CHECK (artifact_format = 'quickjs-function-body-v1'),
  runtime_policy_sha256 CHAR(64) NOT NULL CHECK (runtime_policy_sha256 ~ '^[a-f0-9]{64}$'),
  authorized_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT CHECK (revocation_reason IS NULL OR char_length(revocation_reason) <= 500),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired','exhausted')),
  max_runs INTEGER NOT NULL CHECK (max_runs BETWEEN 1 AND 20),
  runs_used INTEGER NOT NULL DEFAULT 0 CHECK (runs_used >= 0 AND runs_used <= max_runs),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT customer_guest_grants_tenant_job_unique UNIQUE (tenant_id, id),
  CONSTRAINT customer_guest_grants_job_fk FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT customer_guest_grants_artifact_fk FOREIGN KEY (tenant_id, solution_job_id, artifact_id)
    REFERENCES solvex_enterprise.solution_job_artifacts (tenant_id, solution_job_id, id),
  CONSTRAINT customer_guest_grants_expiry CHECK (expires_at > created_at),
  CONSTRAINT customer_guest_grants_revocation CHECK (
    (status <> 'revoked' OR revoked_at IS NOT NULL)
    AND (status = 'revoked' OR revocation_reason IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS customer_guest_grants_lookup_idx
  ON solvex_enterprise.customer_guest_test_grants (tenant_id, solution_job_id, status, expires_at);

CREATE TABLE IF NOT EXISTS solvex_enterprise.customer_guest_test_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  grant_id UUID NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  CONSTRAINT customer_guest_redemptions_grant_fk FOREIGN KEY (tenant_id, grant_id)
    REFERENCES solvex_enterprise.customer_guest_test_grants (tenant_id, id),
  CONSTRAINT customer_guest_redemptions_expiry CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS customer_guest_redemptions_lookup_idx
  ON solvex_enterprise.customer_guest_test_redemptions (tenant_id, grant_id, expires_at);

ALTER TABLE solvex_enterprise.guest_test_sessions ALTER COLUMN product_id DROP NOT NULL;
ALTER TABLE solvex_enterprise.guest_test_runs ALTER COLUMN product_id DROP NOT NULL;

ALTER TABLE solvex_enterprise.guest_test_sessions
  ADD COLUMN IF NOT EXISTS grant_id UUID,
  ADD COLUMN IF NOT EXISTS solution_job_id UUID,
  ADD COLUMN IF NOT EXISTS artifact_id UUID;
ALTER TABLE solvex_enterprise.guest_test_runs
  ADD COLUMN IF NOT EXISTS grant_id UUID,
  ADD COLUMN IF NOT EXISTS solution_job_id UUID,
  ADD COLUMN IF NOT EXISTS artifact_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guest_sessions_grant_fk') THEN
    ALTER TABLE solvex_enterprise.guest_test_sessions
      ADD CONSTRAINT guest_sessions_grant_fk FOREIGN KEY (grant_id)
      REFERENCES solvex_enterprise.customer_guest_test_grants (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guest_runs_grant_fk') THEN
    ALTER TABLE solvex_enterprise.guest_test_runs
      ADD CONSTRAINT guest_runs_grant_fk FOREIGN KEY (grant_id)
      REFERENCES solvex_enterprise.customer_guest_test_grants (id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS guest_test_sessions_grant_idx
  ON solvex_enterprise.guest_test_sessions (tenant_id, grant_id, status, expires_at);
CREATE INDEX IF NOT EXISTS guest_test_runs_grant_idx
  ON solvex_enterprise.guest_test_runs (tenant_id, grant_id, created_at DESC);

-- A durable, tenant-visible Stage 4 receipt is separate from verifier attestation.
CREATE TABLE IF NOT EXISTS solvex_enterprise.customer_guest_stage4_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  grant_id UUID NOT NULL,
  session_id UUID NOT NULL,
  run_id UUID NOT NULL,
  guest_tenant_id TEXT NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  receipt_sha256 CHAR(64) NOT NULL CHECK (receipt_sha256 ~ '^[a-f0-9]{64}$'),
  outcome TEXT NOT NULL CHECK (outcome IN ('succeeded','failed','blocked')),
  receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_guest_stage4_job_fk FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT customer_guest_stage4_grant_fk FOREIGN KEY (tenant_id, grant_id)
    REFERENCES solvex_enterprise.customer_guest_test_grants (tenant_id, id),
  CONSTRAINT customer_guest_stage4_run_unique UNIQUE (tenant_id, run_id)
);
CREATE INDEX IF NOT EXISTS customer_guest_stage4_job_digest_idx
  ON solvex_enterprise.customer_guest_stage4_receipts (tenant_id, solution_job_id, artifact_sha256, created_at DESC);

DO $$
DECLARE table_name TEXT;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname IN ('solvex_enterprise_runtime','solvex_enterprise_verifier')
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'Customer guest grant roles must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;

  FOREACH table_name IN ARRAY ARRAY[
    'customer_guest_test_grants','customer_guest_test_redemptions',
    'customer_guest_stage4_receipts'
  ] LOOP
    EXECUTE format('ALTER TABLE solvex_enterprise.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE solvex_enterprise.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I', table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    REVOKE ALL PRIVILEGES ON TABLE
      solvex_enterprise.customer_guest_test_grants,
      solvex_enterprise.customer_guest_test_redemptions,
      solvex_enterprise.customer_guest_stage4_receipts
      FROM solvex_enterprise_runtime;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.customer_guest_test_grants TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT, UPDATE (redeemed_at) ON solvex_enterprise.customer_guest_test_redemptions TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.customer_guest_stage4_receipts TO solvex_enterprise_runtime;
    GRANT SELECT ON solvex_enterprise.customer_guest_test_grants, solvex_enterprise.customer_guest_test_redemptions TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    REVOKE ALL PRIVILEGES ON TABLE
      solvex_enterprise.customer_guest_test_grants,
      solvex_enterprise.customer_guest_test_redemptions,
      solvex_enterprise.customer_guest_stage4_receipts
      FROM solvex_enterprise_verifier;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_verifier;
    GRANT SELECT ON solvex_enterprise.customer_guest_stage4_receipts TO solvex_enterprise_verifier;
  END IF;
END $$;

-- A redemption token is the only cross-tenant capability. The function performs
-- the lookup and one-time consume atomically; it never exposes a customer table
-- to the guest tenant and returns only the exact grant binding.
CREATE OR REPLACE FUNCTION solvex_enterprise.redeem_customer_guest_test_grant(p_token_hash TEXT)
RETURNS TABLE(
  grant_id UUID, customer_tenant_id TEXT, solution_job_id UUID, artifact_id UUID,
  artifact_sha256 TEXT, artifact_object_key TEXT, storage_profile TEXT,
  artifact_format TEXT, runtime_policy_sha256 TEXT, max_runs INTEGER,
  grant_expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, solvex_enterprise, public
AS $function$
DECLARE g RECORD;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'guest_grant_token_invalid' USING ERRCODE='22023';
  END IF;
  SELECT g0.* INTO g
    FROM solvex_enterprise.customer_guest_test_redemptions r
    JOIN solvex_enterprise.customer_guest_test_grants g0
      ON g0.tenant_id = r.tenant_id AND g0.id = r.grant_id
   WHERE r.token_hash = p_token_hash
     AND r.redeemed_at IS NULL
     AND r.expires_at > clock_timestamp()
     AND g0.status = 'active'
     AND g0.expires_at > clock_timestamp()
   FOR UPDATE OF r, g0;
  IF NOT FOUND THEN RAISE EXCEPTION 'guest_grant_not_redeemable' USING ERRCODE='42501'; END IF;
  UPDATE solvex_enterprise.customer_guest_test_redemptions
     SET redeemed_at = clock_timestamp()
   WHERE token_hash = p_token_hash AND redeemed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'guest_grant_already_redeemed' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT g.id, g.tenant_id, g.solution_job_id, g.artifact_id,
    g.artifact_sha256::text, g.artifact_object_key, g.storage_profile,
    g.artifact_format, g.runtime_policy_sha256::text, g.max_runs, g.expires_at;
END;
$function$;
REVOKE ALL ON FUNCTION solvex_enterprise.redeem_customer_guest_test_grant(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.redeem_customer_guest_test_grant(TEXT) TO solvex_enterprise_runtime;

CREATE OR REPLACE FUNCTION solvex_enterprise.reserve_customer_guest_test_run(
  p_guest_tenant TEXT, p_session_id UUID, p_run_id UUID
)
RETURNS TABLE(
  run_id UUID, session_id UUID, guest_tenant_id TEXT, grant_id UUID,
  customer_tenant_id TEXT, solution_job_id UUID, artifact_id UUID,
  artifact_sha256 TEXT, artifact_object_key TEXT, storage_profile TEXT,
  artifact_format TEXT, runtime_policy_sha256 TEXT
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, solvex_enterprise, public
AS $function$
DECLARE s RECORD; g RECORD;
BEGIN
  SELECT * INTO s FROM solvex_enterprise.guest_test_sessions
   WHERE id = p_session_id AND tenant_id = p_guest_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'guest_session_not_found' USING ERRCODE='42501'; END IF;
  SELECT * INTO g FROM solvex_enterprise.customer_guest_test_grants
   WHERE id = s.grant_id FOR UPDATE;
  IF NOT FOUND OR g.status <> 'active' OR g.expires_at <= clock_timestamp()
     OR s.expires_at <= clock_timestamp() OR s.status <> 'active'
     OR s.solution_job_id IS DISTINCT FROM g.solution_job_id
     OR s.artifact_id IS DISTINCT FROM g.artifact_id
     OR s.artifact_sha256::text IS DISTINCT FROM g.artifact_sha256::text
     OR g.runs_used >= g.max_runs OR s.runs_used >= s.max_runs THEN
    RAISE EXCEPTION 'customer_guest_grant_not_usable' USING ERRCODE='42501';
  END IF;
  UPDATE solvex_enterprise.customer_guest_test_grants
     SET runs_used = runs_used + 1,
         status = CASE WHEN runs_used + 1 >= max_runs THEN 'exhausted' ELSE status END
   WHERE id = g.id;
  UPDATE solvex_enterprise.guest_test_sessions
     SET runs_used = runs_used + 1,
         status = CASE WHEN runs_used + 1 >= max_runs THEN 'consumed' ELSE status END
   WHERE id = s.id AND tenant_id = p_guest_tenant;
  INSERT INTO solvex_enterprise.guest_test_runs
    (id, tenant_id, session_id, product_id, artifact_sha256, status, started_at,
     grant_id, solution_job_id, artifact_id)
  VALUES (p_run_id, p_guest_tenant, s.id, s.product_id, g.artifact_sha256,
          'queued', NULL, g.id, g.solution_job_id, g.artifact_id);
  RETURN QUERY SELECT p_run_id, s.id, p_guest_tenant, g.id, g.tenant_id,
    g.solution_job_id, g.artifact_id, g.artifact_sha256::text, g.artifact_object_key,
    g.storage_profile, g.artifact_format, g.runtime_policy_sha256::text;
END;
$function$;
REVOKE ALL ON FUNCTION solvex_enterprise.reserve_customer_guest_test_run(TEXT,UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.reserve_customer_guest_test_run(TEXT,UUID,UUID) TO solvex_enterprise_runtime;

CREATE OR REPLACE FUNCTION solvex_enterprise.record_customer_guest_stage4_receipt(
  p_guest_tenant TEXT, p_run_id UUID, p_receipt_sha256 TEXT,
  p_outcome TEXT, p_receipt JSONB
)
RETURNS TABLE(receipt_id UUID, customer_tenant_id TEXT, solution_job_id UUID, artifact_sha256 TEXT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, solvex_enterprise, public
AS $function$
DECLARE r RECORD; g RECORD; v_id UUID;
BEGIN
  IF p_receipt_sha256 IS NULL OR p_receipt_sha256 !~ '^[a-f0-9]{64}$'
     OR p_outcome NOT IN ('succeeded','failed','blocked')
     OR p_receipt IS NULL OR jsonb_typeof(p_receipt) <> 'object' THEN
    RAISE EXCEPTION 'guest_stage4_receipt_invalid' USING ERRCODE='22023';
  END IF;
  SELECT * INTO r FROM solvex_enterprise.guest_test_runs WHERE id = p_run_id AND tenant_id = p_guest_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'guest_run_not_found' USING ERRCODE='42501'; END IF;
  SELECT * INTO g FROM solvex_enterprise.customer_guest_test_grants WHERE id = r.grant_id;
  IF NOT FOUND OR g.solution_job_id IS DISTINCT FROM r.solution_job_id
     OR g.artifact_id IS DISTINCT FROM r.artifact_id
     OR g.artifact_sha256::text IS DISTINCT FROM r.artifact_sha256::text THEN
    RAISE EXCEPTION 'guest_stage4_binding_mismatch' USING ERRCODE='42501';
  END IF;
  UPDATE solvex_enterprise.guest_test_runs
     SET status = CASE WHEN p_outcome = 'succeeded' THEN 'succeeded' WHEN p_outcome = 'failed' THEN 'failed' ELSE 'blocked' END,
         finished_at = clock_timestamp(), receipt = p_receipt
   WHERE id = p_run_id AND tenant_id = p_guest_tenant;
  INSERT INTO solvex_enterprise.customer_guest_stage4_receipts
    (tenant_id, solution_job_id, grant_id, session_id, run_id, guest_tenant_id,
     artifact_sha256, receipt_sha256, outcome, receipt)
  VALUES (g.tenant_id, g.solution_job_id, g.id, r.session_id, r.id, p_guest_tenant,
          g.artifact_sha256, p_receipt_sha256, p_outcome, p_receipt)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, g.tenant_id, g.solution_job_id, g.artifact_sha256::text;
END;
$function$;
REVOKE ALL ON FUNCTION solvex_enterprise.record_customer_guest_stage4_receipt(TEXT,UUID,TEXT,TEXT,JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.record_customer_guest_stage4_receipt(TEXT,UUID,TEXT,TEXT,JSONB) TO solvex_enterprise_runtime;

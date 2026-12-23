-- TEST-ONLY. Apply only to the disposable SOLVEX isolation test branch.
-- Requires a pre-provisioned LOGIN role named solvex_ci_isolation.
-- Creates a per-branch random HMAC key internally; never prints or returns it.
-- The issuer is restricted to the two fixed fixture tenants and exact test role.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS solvex_private;
CREATE TABLE IF NOT EXISTS solvex_private.isolation_test_secrets (
  secret_name text PRIMARY KEY,
  secret_value text NOT NULL CHECK (length(secret_value) >= 32)
);
INSERT INTO solvex_private.isolation_test_secrets(secret_name, secret_value)
VALUES ('DISPOSABLE_ISOLATION_HMAC', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
ON CONFLICT (secret_name) DO NOTHING;

CREATE OR REPLACE FUNCTION solvex_private.current_claims()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, solvex_private
AS $function$
DECLARE token text; payload text; signature text; secret text; claims jsonb;
BEGIN
  token := current_setting('app.auth_token', true);
  IF coalesce(token, '') = '' OR length(token) > 4096 OR position('.' IN token) = 0 THEN RETURN NULL; END IF;
  payload := split_part(token, '.', 1);
  signature := split_part(token, '.', 2);
  IF payload = '' OR signature !~ '^[a-f0-9]{64}$' OR split_part(token, '.', 3) <> '' THEN RETURN NULL; END IF;
  SELECT secret_value INTO secret FROM solvex_private.isolation_test_secrets
   WHERE secret_name = 'DISPOSABLE_ISOLATION_HMAC';
  IF secret IS NULL OR encode(public.hmac(convert_to(payload, 'UTF8'), convert_to(secret, 'UTF8'), 'sha256'), 'hex') <> signature THEN RETURN NULL; END IF;
  BEGIN
    claims := convert_from(decode(payload, 'base64'), 'UTF8')::jsonb;
  EXCEPTION WHEN OTHERS THEN RETURN NULL;
  END;
  IF (claims->>'expires_at') IS NULL
     OR (claims->>'expires_at')::bigint <= floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint
     OR claims->>'tenant_id' NOT IN ('tenant-enterprise-demo', 'tenant-isolation-test-b') THEN
    RETURN NULL;
  END IF;
  RETURN claims;
END
$function$;

CREATE OR REPLACE FUNCTION solvex_private.issue_ci_isolation_token(p_tenant text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, solvex_private
AS $function$
DECLARE secret text; claims jsonb; payload text; signature text;
BEGIN
  IF session_user <> 'solvex_ci_isolation' THEN RAISE EXCEPTION 'test role required' USING ERRCODE = '42501'; END IF;
  IF p_tenant NOT IN ('tenant-enterprise-demo', 'tenant-isolation-test-b') THEN RAISE EXCEPTION 'fixture tenant not allowlisted' USING ERRCODE = '42501'; END IF;
  SELECT secret_value INTO secret FROM solvex_private.isolation_test_secrets
   WHERE secret_name = 'DISPOSABLE_ISOLATION_HMAC';
  IF secret IS NULL THEN RAISE EXCEPTION 'test signing key unavailable'; END IF;
  claims := jsonb_build_object(
    'tenant_id', p_tenant,
    'issued_at', floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    'expires_at', floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint + 300000
  );
  payload := replace(encode(convert_to(claims::text, 'UTF8'), 'base64'), E'\\n', '');
  signature := encode(public.hmac(convert_to(payload, 'UTF8'), convert_to(secret, 'UTF8'), 'sha256'), 'hex');
  RETURN payload || '.' || signature;
END
$function$;

REVOKE ALL ON FUNCTION solvex_private.current_claims() FROM PUBLIC;
REVOKE ALL ON FUNCTION solvex_private.issue_ci_isolation_token(text) FROM PUBLIC;
GRANT USAGE ON SCHEMA solvex_private, solvex_enterprise TO solvex_ci_isolation;
REVOKE ALL ON TABLE solvex_private.isolation_test_secrets FROM solvex_ci_isolation;
GRANT EXECUTE ON FUNCTION solvex_private.current_claims() TO solvex_ci_isolation;
GRANT EXECUTE ON FUNCTION solvex_private.issue_ci_isolation_token(text) TO solvex_ci_isolation;
GRANT EXECUTE ON FUNCTION solvex_private.current_claims() TO solvex_ci_isolation;
GRANT SELECT, INSERT ON solvex_enterprise.problem_submissions, solvex_enterprise.problem_reviews, solvex_enterprise.solution_jobs, solvex_enterprise.solution_job_reviews, solvex_enterprise.solution_job_stage_evidence, solvex_enterprise.worker_dispatch_nonces, solvex_enterprise.solution_job_artifacts, solvex_enterprise.solution_job_verifications, solvex_enterprise.verifier_attestation_nonces, solvex_enterprise.solution_job_proposals TO solvex_ci_isolation;
GRANT UPDATE (tenant_id) ON solvex_enterprise.problem_submissions TO solvex_ci_isolation;

DO $policies$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'problem_submissions','problem_reviews','solution_jobs','solution_job_reviews',
    'solution_job_stage_evidence','worker_dispatch_nonces','solution_job_artifacts',
    'solution_job_verifications','verifier_attestation_nonces','solution_job_proposals'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = (solvex_private.current_claims()->>''tenant_id'')) WITH CHECK (tenant_id = (solvex_private.current_claims()->>''tenant_id''))',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;
END
$policies$;
COMMIT;

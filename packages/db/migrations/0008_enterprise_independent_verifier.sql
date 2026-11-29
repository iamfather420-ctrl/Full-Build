-- Independent verifier attestations and replay protection.
-- Additive only. Requires migrations 0006 and 0007 first. Never auto-applied.
CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_artifacts (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  object_key TEXT NOT NULL CHECK (char_length(object_key) BETWEEN 1 AND 512 AND position('..' in object_key) = 0),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  artifact_sha256 TEXT NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  verifier_id TEXT NOT NULL CHECK (char_length(verifier_id) BETWEEN 1 AND 160),
  verifier_profile TEXT NOT NULL CHECK (verifier_profile ~ '^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$'),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_bundle_sha256 TEXT NOT NULL CHECK (evidence_bundle_sha256 ~ '^[a-f0-9]{64}$'),
  verdict TEXT NOT NULL CHECK (verdict IN ('VERIFIED','REJECTED')),
  key_id TEXT NOT NULL CHECK (char_length(key_id) BETWEEN 1 AND 128),
  signed_payload JSONB NOT NULL CHECK (jsonb_typeof(signed_payload) = 'object'),
  signature_base64 TEXT NOT NULL CHECK (char_length(signature_base64) BETWEEN 80 AND 100),
  payload_sha256 TEXT NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  signature_sha256 TEXT NOT NULL CHECK (signature_sha256 ~ '^[a-f0-9]{64}$'),
  verified_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT solution_job_verifications_one_per_job UNIQUE (tenant_id, solution_job_id),
  CONSTRAINT solution_job_verifications_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT solution_job_verifications_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.verifier_attestation_nonces (
  tenant_id TEXT NOT NULL,
  nonce_sha256 TEXT NOT NULL CHECK (nonce_sha256 ~ '^[a-f0-9]{64}$'),
  solution_job_id UUID NOT NULL,
  verifier_id TEXT NOT NULL CHECK (char_length(verifier_id) BETWEEN 1 AND 160),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT verifier_attestation_nonces_tenant_nonce_pk PRIMARY KEY (tenant_id, nonce_sha256),
  CONSTRAINT verifier_attestation_nonces_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS verifier_attestation_nonces_expiry_idx
  ON solvex_enterprise.verifier_attestation_nonces (expires_at);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'solution_job_artifacts','solution_job_verifications','verifier_attestation_nonces'
  ] LOOP
    EXECUTE format('ALTER TABLE solvex_enterprise.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE solvex_enterprise.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_artifacts TO solvex_enterprise_runtime;
    GRANT SELECT ON solvex_enterprise.solution_job_verifications TO solvex_enterprise_runtime;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = 'solvex_enterprise_verifier'
         AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'solvex_enterprise_verifier must be LOGIN, non-superuser, non-BYPASSRLS, and unable to create roles';
    END IF;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_verifier;
    GRANT SELECT ON solvex_enterprise.solution_jobs TO solvex_enterprise_verifier;
    GRANT SELECT ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_verifier;
    GRANT SELECT ON solvex_enterprise.solution_job_artifacts TO solvex_enterprise_verifier;
    GRANT INSERT ON solvex_enterprise.solution_job_verifications TO solvex_enterprise_verifier;
    GRANT SELECT, INSERT ON solvex_enterprise.verifier_attestation_nonces TO solvex_enterprise_verifier;
  END IF;
END $$;
),
  content_type TEXT NOT NULL CHECK (content_type IN ('text/plain','application/json','application/zip','application/octet-stream')),
  size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT solution_job_artifacts_one_per_job UNIQUE (tenant_id, solution_job_id),
  CONSTRAINT solution_job_artifacts_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT solution_job_artifacts_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_verifications (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  verifier_id TEXT NOT NULL CHECK (char_length(verifier_id) BETWEEN 1 AND 160),
  verifier_profile TEXT NOT NULL CHECK (verifier_profile ~ '^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$'),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_bundle_sha256 TEXT NOT NULL CHECK (evidence_bundle_sha256 ~ '^[a-f0-9]{64}$'),
  verdict TEXT NOT NULL CHECK (verdict IN ('VERIFIED','REJECTED')),
  key_id TEXT NOT NULL CHECK (char_length(key_id) BETWEEN 1 AND 128),
  signed_payload JSONB NOT NULL CHECK (jsonb_typeof(signed_payload) = 'object'),
  signature_base64 TEXT NOT NULL CHECK (char_length(signature_base64) BETWEEN 80 AND 100),
  payload_sha256 TEXT NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  signature_sha256 TEXT NOT NULL CHECK (signature_sha256 ~ '^[a-f0-9]{64}$'),
  verified_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT solution_job_verifications_one_per_job UNIQUE (tenant_id, solution_job_id),
  CONSTRAINT solution_job_verifications_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT solution_job_verifications_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.verifier_attestation_nonces (
  tenant_id TEXT NOT NULL,
  nonce_sha256 TEXT NOT NULL CHECK (nonce_sha256 ~ '^[a-f0-9]{64}$'),
  solution_job_id UUID NOT NULL,
  verifier_id TEXT NOT NULL CHECK (char_length(verifier_id) BETWEEN 1 AND 160),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT verifier_attestation_nonces_tenant_nonce_pk PRIMARY KEY (tenant_id, nonce_sha256),
  CONSTRAINT verifier_attestation_nonces_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS verifier_attestation_nonces_expiry_idx
  ON solvex_enterprise.verifier_attestation_nonces (expires_at);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'solution_job_verifications','verifier_attestation_nonces'
  ] LOOP
    EXECUTE format('ALTER TABLE solvex_enterprise.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE solvex_enterprise.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_verifications TO solvex_enterprise_runtime;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = 'solvex_enterprise_verifier'
         AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'solvex_enterprise_verifier must be LOGIN, non-superuser, non-BYPASSRLS, and unable to create roles';
    END IF;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_verifier;
    GRANT SELECT ON solvex_enterprise.solution_jobs TO solvex_enterprise_verifier;
    GRANT SELECT ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_verifier;
    GRANT INSERT ON solvex_enterprise.solution_job_verifications TO solvex_enterprise_verifier;
    GRANT SELECT, INSERT ON solvex_enterprise.verifier_attestation_nonces TO solvex_enterprise_verifier;
  END IF;
END $$;

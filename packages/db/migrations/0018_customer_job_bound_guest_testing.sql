-- Customer-owned, job-bound Stage 4 guest testing and durable receipt bridge to Stage 5.
-- Additive only. This migration does not create grants, run customer code, or enable execution.

-- The existing customer-trial flow records explicit submitter consent in problem_reviews.
-- Extend the existing decision constraint to include that distinct consent marker.
ALTER TABLE solvex_enterprise.problem_reviews
  DROP CONSTRAINT IF EXISTS problem_reviews_decision_check;
ALTER TABLE solvex_enterprise.problem_reviews
  ADD CONSTRAINT problem_reviews_decision_check
  CHECK (decision IN (
    'ACCEPT_FOR_ANALYSIS',
    'RETURN_FOR_REVISION',
    'CLOSE',
    'CUSTOMER_ACCEPTED_FOR_TRIAL'
  ));

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_jit_candidates (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  source_sha256 CHAR(64) NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_test_grants (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  candidate_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  object_key TEXT NOT NULL CHECK (
    char_length(object_key) BETWEEN 1 AND 512
    AND position('..' in object_key) = 0
    AND object_key !~ '^/'
    AND position(chr(92) in object_key) = 0
  ),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  artifact_format TEXT NOT NULL CHECK (artifact_format = 'node-esm-default-function-v1'),
  runtime_policy_sha256 CHAR(64) NOT NULL CHECK (runtime_policy_sha256 ~ '^[a-f0-9]{64}$'),
  token_sha256 CHAR(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  authorized_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked','consumed')),
  max_runs INTEGER NOT NULL DEFAULT 3 CHECK (max_runs BETWEEN 1 AND 20),
  runs_used INTEGER NOT NULL DEFAULT 0 CHECK (runs_used >= 0 AND runs_used <= max_runs),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT CHECK (revocation_reason IS NULL OR char_length(revocation_reason) <= 500),
  CONSTRAINT guest_test_grants_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_test_grants_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT guest_test_grants_candidate_fk
    FOREIGN KEY (tenant_id, solution_job_id, candidate_id)
    REFERENCES solvex_enterprise.solution_job_jit_candidates (tenant_id, solution_job_id, id),
  CONSTRAINT guest_test_grants_expiry CHECK (expires_at > created_at),
  CONSTRAINT guest_test_grants_revocation CHECK (
    (status <> 'revoked' OR revoked_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS guest_test_grants_one_active_per_job
  ON solvex_enterprise.guest_test_grants (tenant_id, solution_job_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS guest_test_grants_expiry_idx
  ON solvex_enterprise.guest_test_grants (tenant_id, expires_at);

ALTER TABLE solvex_enterprise.guest_test_sessions
  ADD COLUMN IF NOT EXISTS candidate_id UUID,
  ADD COLUMN IF NOT EXISTS grant_id UUID,
  ADD COLUMN IF NOT EXISTS solution_job_id UUID,
  ADD COLUMN IF NOT EXISTS source_tenant_id TEXT,
  ADD COLUMN IF NOT EXISTS artifact_object_key TEXT,
  ADD COLUMN IF NOT EXISTS storage_profile TEXT,
  ADD COLUMN IF NOT EXISTS artifact_format TEXT,
  ADD COLUMN IF NOT EXISTS runtime_policy_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS grant_token_sha256 CHAR(64);

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_customer_test_receipts (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  grant_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  guest_session_id UUID NOT NULL,
  guest_run_id UUID NOT NULL,
  candidate_id UUID NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED','FAILED','BLOCKED')),
  passed BOOLEAN NOT NULL,
  receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_test_receipts_tenant_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT customer_test_receipts_grant_fk
    FOREIGN KEY (tenant_id, grant_id)
    REFERENCES solvex_enterprise.guest_test_grants (tenant_id, id),
  CONSTRAINT customer_test_receipts_candidate_fk
    FOREIGN KEY (tenant_id, solution_job_id, candidate_id)
    REFERENCES solvex_enterprise.solution_job_jit_candidates (tenant_id, solution_job_id, id),
  CONSTRAINT customer_test_receipts_tenant_run_unique UNIQUE (tenant_id, guest_run_id),
  CONSTRAINT customer_test_receipts_tenant_id_id_unique UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS customer_test_receipts_job_created_idx
  ON solvex_enterprise.solution_job_customer_test_receipts
    (tenant_id, solution_job_id, created_at DESC);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'solution_job_jit_candidates','guest_test_grants','solution_job_customer_test_receipts'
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
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_runtime'
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_jit_candidates TO solvex_enterprise_runtime;
    GRANT SELECT ON solvex_enterprise.solution_job_jit_candidates TO solvex_enterprise_verifier_control;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT UPDATE (status, runs_used, revoked_at, revocation_reason)
      ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_jit_candidates,
      solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier_control') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier_control;
  END IF;
END
$$;
),
  candidate_sha256 CHAR(64) NOT NULL CHECK (candidate_sha256 ~ '^[a-f0-9]{64}CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_test_grants (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  artifact_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  object_key TEXT NOT NULL CHECK (
    char_length(object_key) BETWEEN 1 AND 512
    AND position('..' in object_key) = 0
    AND object_key !~ '^/'
    AND position(chr(92) in object_key) = 0
  ),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  artifact_format TEXT NOT NULL CHECK (artifact_format = 'node-esm-default-function-v1'),
  runtime_policy_sha256 CHAR(64) NOT NULL CHECK (runtime_policy_sha256 ~ '^[a-f0-9]{64}$'),
  token_sha256 CHAR(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  authorized_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked','consumed')),
  max_runs INTEGER NOT NULL DEFAULT 3 CHECK (max_runs BETWEEN 1 AND 20),
  runs_used INTEGER NOT NULL DEFAULT 0 CHECK (runs_used >= 0 AND runs_used <= max_runs),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT CHECK (revocation_reason IS NULL OR char_length(revocation_reason) <= 500),
  CONSTRAINT guest_test_grants_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_test_grants_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT guest_test_grants_artifact_fk
    FOREIGN KEY (tenant_id, solution_job_id, artifact_id)
    REFERENCES solvex_enterprise.solution_job_artifacts (tenant_id, solution_job_id, id),
  CONSTRAINT guest_test_grants_expiry CHECK (expires_at > created_at),
  CONSTRAINT guest_test_grants_revocation CHECK (
    (status <> 'revoked' OR revoked_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS guest_test_grants_one_active_per_job
  ON solvex_enterprise.guest_test_grants (tenant_id, solution_job_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS guest_test_grants_expiry_idx
  ON solvex_enterprise.guest_test_grants (tenant_id, expires_at);

ALTER TABLE solvex_enterprise.guest_test_sessions
  ADD COLUMN IF NOT EXISTS grant_id UUID,
  ADD COLUMN IF NOT EXISTS solution_job_id UUID,
  ADD COLUMN IF NOT EXISTS source_tenant_id TEXT,
  ADD COLUMN IF NOT EXISTS artifact_object_key TEXT,
  ADD COLUMN IF NOT EXISTS storage_profile TEXT,
  ADD COLUMN IF NOT EXISTS artifact_format TEXT,
  ADD COLUMN IF NOT EXISTS runtime_policy_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS grant_token_sha256 CHAR(64);

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_customer_test_receipts (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  grant_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  guest_session_id UUID NOT NULL,
  guest_run_id UUID NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED','FAILED','BLOCKED')),
  passed BOOLEAN NOT NULL,
  receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_test_receipts_tenant_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT customer_test_receipts_grant_fk
    FOREIGN KEY (tenant_id, grant_id)
    REFERENCES solvex_enterprise.guest_test_grants (tenant_id, id),
  CONSTRAINT customer_test_receipts_tenant_run_unique UNIQUE (tenant_id, guest_run_id),
  CONSTRAINT customer_test_receipts_tenant_id_id_unique UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS customer_test_receipts_job_created_idx
  ON solvex_enterprise.solution_job_customer_test_receipts
    (tenant_id, solution_job_id, created_at DESC);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'guest_test_grants','solution_job_customer_test_receipts'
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
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_runtime'
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT UPDATE (status, runs_used, revoked_at, revocation_reason)
      ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier_control') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier_control;
  END IF;
END
$$;
),
  object_key TEXT NOT NULL CHECK (
    char_length(object_key) BETWEEN 1 AND 512
    AND position('..' in object_key) = 0
    AND object_key !~ '^/'
    AND position(chr(92) in object_key) = 0
  ),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  content_type TEXT NOT NULL CHECK (content_type = 'text/plain'),
  artifact_format TEXT NOT NULL CHECK (artifact_format = 'node-esm-default-function-v1'),
  runtime_policy_sha256 CHAR(64) NOT NULL CHECK (runtime_policy_sha256 ~ '^[a-f0-9]{64}CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_test_grants (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  artifact_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  object_key TEXT NOT NULL CHECK (
    char_length(object_key) BETWEEN 1 AND 512
    AND position('..' in object_key) = 0
    AND object_key !~ '^/'
    AND position(chr(92) in object_key) = 0
  ),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  artifact_format TEXT NOT NULL CHECK (artifact_format = 'node-esm-default-function-v1'),
  runtime_policy_sha256 CHAR(64) NOT NULL CHECK (runtime_policy_sha256 ~ '^[a-f0-9]{64}$'),
  token_sha256 CHAR(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  authorized_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked','consumed')),
  max_runs INTEGER NOT NULL DEFAULT 3 CHECK (max_runs BETWEEN 1 AND 20),
  runs_used INTEGER NOT NULL DEFAULT 0 CHECK (runs_used >= 0 AND runs_used <= max_runs),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT CHECK (revocation_reason IS NULL OR char_length(revocation_reason) <= 500),
  CONSTRAINT guest_test_grants_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_test_grants_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT guest_test_grants_artifact_fk
    FOREIGN KEY (tenant_id, solution_job_id, artifact_id)
    REFERENCES solvex_enterprise.solution_job_artifacts (tenant_id, solution_job_id, id),
  CONSTRAINT guest_test_grants_expiry CHECK (expires_at > created_at),
  CONSTRAINT guest_test_grants_revocation CHECK (
    (status <> 'revoked' OR revoked_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS guest_test_grants_one_active_per_job
  ON solvex_enterprise.guest_test_grants (tenant_id, solution_job_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS guest_test_grants_expiry_idx
  ON solvex_enterprise.guest_test_grants (tenant_id, expires_at);

ALTER TABLE solvex_enterprise.guest_test_sessions
  ADD COLUMN IF NOT EXISTS grant_id UUID,
  ADD COLUMN IF NOT EXISTS solution_job_id UUID,
  ADD COLUMN IF NOT EXISTS source_tenant_id TEXT,
  ADD COLUMN IF NOT EXISTS artifact_object_key TEXT,
  ADD COLUMN IF NOT EXISTS storage_profile TEXT,
  ADD COLUMN IF NOT EXISTS artifact_format TEXT,
  ADD COLUMN IF NOT EXISTS runtime_policy_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS grant_token_sha256 CHAR(64);

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_customer_test_receipts (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  grant_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  guest_session_id UUID NOT NULL,
  guest_run_id UUID NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED','FAILED','BLOCKED')),
  passed BOOLEAN NOT NULL,
  receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_test_receipts_tenant_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT customer_test_receipts_grant_fk
    FOREIGN KEY (tenant_id, grant_id)
    REFERENCES solvex_enterprise.guest_test_grants (tenant_id, id),
  CONSTRAINT customer_test_receipts_tenant_run_unique UNIQUE (tenant_id, guest_run_id),
  CONSTRAINT customer_test_receipts_tenant_id_id_unique UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS customer_test_receipts_job_created_idx
  ON solvex_enterprise.solution_job_customer_test_receipts
    (tenant_id, solution_job_id, created_at DESC);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'guest_test_grants','solution_job_customer_test_receipts'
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
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_runtime'
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT UPDATE (status, runs_used, revoked_at, revocation_reason)
      ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier_control') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier_control;
  END IF;
END
$$;
),
  size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT solution_job_jit_candidates_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT solution_job_jit_candidates_tenant_job_id_unique
    UNIQUE (tenant_id, solution_job_id, id),
  CONSTRAINT solution_job_jit_candidates_digest_unique
    UNIQUE (tenant_id, solution_job_id, candidate_sha256)
);

CREATE INDEX IF NOT EXISTS solution_job_jit_candidates_job_created_idx
  ON solvex_enterprise.solution_job_jit_candidates (tenant_id, solution_job_id, created_at DESC);

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_test_grants (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  artifact_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  object_key TEXT NOT NULL CHECK (
    char_length(object_key) BETWEEN 1 AND 512
    AND position('..' in object_key) = 0
    AND object_key !~ '^/'
    AND position(chr(92) in object_key) = 0
  ),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  artifact_format TEXT NOT NULL CHECK (artifact_format = 'node-esm-default-function-v1'),
  runtime_policy_sha256 CHAR(64) NOT NULL CHECK (runtime_policy_sha256 ~ '^[a-f0-9]{64}$'),
  token_sha256 CHAR(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  authorized_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked','consumed')),
  max_runs INTEGER NOT NULL DEFAULT 3 CHECK (max_runs BETWEEN 1 AND 20),
  runs_used INTEGER NOT NULL DEFAULT 0 CHECK (runs_used >= 0 AND runs_used <= max_runs),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT CHECK (revocation_reason IS NULL OR char_length(revocation_reason) <= 500),
  CONSTRAINT guest_test_grants_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_test_grants_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT guest_test_grants_artifact_fk
    FOREIGN KEY (tenant_id, solution_job_id, artifact_id)
    REFERENCES solvex_enterprise.solution_job_artifacts (tenant_id, solution_job_id, id),
  CONSTRAINT guest_test_grants_expiry CHECK (expires_at > created_at),
  CONSTRAINT guest_test_grants_revocation CHECK (
    (status <> 'revoked' OR revoked_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS guest_test_grants_one_active_per_job
  ON solvex_enterprise.guest_test_grants (tenant_id, solution_job_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS guest_test_grants_expiry_idx
  ON solvex_enterprise.guest_test_grants (tenant_id, expires_at);

ALTER TABLE solvex_enterprise.guest_test_sessions
  ADD COLUMN IF NOT EXISTS grant_id UUID,
  ADD COLUMN IF NOT EXISTS solution_job_id UUID,
  ADD COLUMN IF NOT EXISTS source_tenant_id TEXT,
  ADD COLUMN IF NOT EXISTS artifact_object_key TEXT,
  ADD COLUMN IF NOT EXISTS storage_profile TEXT,
  ADD COLUMN IF NOT EXISTS artifact_format TEXT,
  ADD COLUMN IF NOT EXISTS runtime_policy_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS grant_token_sha256 CHAR(64);

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_customer_test_receipts (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  grant_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  guest_session_id UUID NOT NULL,
  guest_run_id UUID NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED','FAILED','BLOCKED')),
  passed BOOLEAN NOT NULL,
  receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_test_receipts_tenant_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT customer_test_receipts_grant_fk
    FOREIGN KEY (tenant_id, grant_id)
    REFERENCES solvex_enterprise.guest_test_grants (tenant_id, id),
  CONSTRAINT customer_test_receipts_tenant_run_unique UNIQUE (tenant_id, guest_run_id),
  CONSTRAINT customer_test_receipts_tenant_id_id_unique UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS customer_test_receipts_job_created_idx
  ON solvex_enterprise.solution_job_customer_test_receipts
    (tenant_id, solution_job_id, created_at DESC);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'guest_test_grants','solution_job_customer_test_receipts'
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
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'solvex_enterprise_runtime'
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'solvex_enterprise_runtime must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT UPDATE (status, runs_used, revoked_at, revocation_reason)
      ON solvex_enterprise.guest_test_grants TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier_control') THEN
    GRANT SELECT ON solvex_enterprise.solution_job_customer_test_receipts
      TO solvex_enterprise_verifier_control;
  END IF;
END
$$;

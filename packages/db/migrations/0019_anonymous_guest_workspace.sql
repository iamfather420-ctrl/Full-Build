-- Account-free, short-lived pre-purchase workspace sessions.
-- Additive only. Applying this migration creates isolated session storage; it does not
-- enable guest runner execution, create user identities, approve products, or authorize release.

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_workspace_sessions (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  token_sha256 CHAR(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked')),
  submission_count INTEGER NOT NULL DEFAULT 0 CHECK (submission_count BETWEEN 0 AND 5),
  run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count BETWEEN 0 AND 20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT guest_workspace_sessions_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_workspace_sessions_guest_tenant CHECK (tenant_id ~ '^guest:[0-9a-f-]{36}$'),
  CONSTRAINT guest_workspace_sessions_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS guest_workspace_sessions_expiry_idx
  ON solvex_enterprise.guest_workspace_sessions (expires_at);

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_workspace_problems (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  session_id UUID NOT NULL,
  engine_problem_id TEXT CHECK (engine_problem_id IS NULL OR engine_problem_id ~ '^PRB-[a-f0-9]{24}
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  industry TEXT NOT NULL CHECK (char_length(industry) BETWEEN 1 AND 120),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 20 AND 20000),
  constraints JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(constraints) = 'array'),
  status TEXT NOT NULL CHECK (status IN ('PROCESSED','BLOCKED','FAILED')),
  engine_receipt JSONB NOT NULL CHECK (jsonb_typeof(engine_receipt) = 'object'),
  jit_artifact_id TEXT,
  jit_sha256 CHAR(64) CHECK (jit_sha256 IS NULL OR jit_sha256 ~ '^[a-f0-9]{64}$'),
  jit_source TEXT CHECK (jit_source IS NULL OR octet_length(jit_source) BETWEEN 1 AND 65536),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT guest_workspace_problems_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT guest_workspace_problems_session_fk
    FOREIGN KEY (tenant_id, session_id)
    REFERENCES solvex_enterprise.guest_workspace_sessions (tenant_id, id),
  CONSTRAINT guest_workspace_problems_session_engine_id_unique
    UNIQUE (tenant_id, session_id, engine_problem_id),
  CONSTRAINT guest_workspace_problems_artifact_binding
    CHECK ((jit_artifact_id IS NULL AND jit_sha256 IS NULL AND jit_source IS NULL)
        OR (jit_artifact_id IS NOT NULL AND jit_sha256 IS NOT NULL AND jit_source IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS guest_workspace_problems_session_created_idx
  ON solvex_enterprise.guest_workspace_problems (tenant_id, session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_workspace_runs (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  session_id UUID NOT NULL,
  problem_record_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL CHECK (status IN ('PASSED','FAILED','BLOCKED')),
  receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT guest_workspace_runs_session_fk
    FOREIGN KEY (tenant_id, session_id)
    REFERENCES solvex_enterprise.guest_workspace_sessions (tenant_id, id),
  CONSTRAINT guest_workspace_runs_problem_fk
    FOREIGN KEY (tenant_id, problem_record_id)
    REFERENCES solvex_enterprise.guest_workspace_problems (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS guest_workspace_runs_problem_created_idx
  ON solvex_enterprise.guest_workspace_runs (tenant_id, problem_record_id, created_at DESC);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'guest_workspace_sessions',
    'guest_workspace_problems',
    'guest_workspace_runs'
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
END $$;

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
    GRANT SELECT, INSERT, UPDATE (status, submission_count, run_count, last_seen_at)
      ON solvex_enterprise.guest_workspace_sessions TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_workspace_problems TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_workspace_runs TO solvex_enterprise_runtime;
  END IF;
END $$;
),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  industry TEXT NOT NULL CHECK (char_length(industry) BETWEEN 1 AND 120),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 20 AND 20000),
  constraints JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(constraints) = 'array'),
  status TEXT NOT NULL CHECK (status IN ('PROCESSED','BLOCKED','FAILED')),
  engine_receipt JSONB NOT NULL CHECK (jsonb_typeof(engine_receipt) = 'object'),
  jit_artifact_id TEXT,
  jit_sha256 CHAR(64) CHECK (jit_sha256 IS NULL OR jit_sha256 ~ '^[a-f0-9]{64}$'),
  jit_source TEXT CHECK (jit_source IS NULL OR octet_length(jit_source) BETWEEN 1 AND 65536),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT guest_workspace_problems_session_fk
    FOREIGN KEY (tenant_id, session_id)
    REFERENCES solvex_enterprise.guest_workspace_sessions (tenant_id, id),
  CONSTRAINT guest_workspace_problems_session_engine_id_unique
    UNIQUE (tenant_id, session_id, engine_problem_id),
  CONSTRAINT guest_workspace_problems_artifact_binding
    CHECK ((jit_artifact_id IS NULL AND jit_sha256 IS NULL AND jit_source IS NULL)
        OR (jit_artifact_id IS NOT NULL AND jit_sha256 IS NOT NULL AND jit_source IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS guest_workspace_problems_session_created_idx
  ON solvex_enterprise.guest_workspace_problems (tenant_id, session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_workspace_runs (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  session_id UUID NOT NULL,
  problem_record_id UUID NOT NULL,
  artifact_sha256 CHAR(64) NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL CHECK (status IN ('PASSED','FAILED','BLOCKED')),
  receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT guest_workspace_runs_session_fk
    FOREIGN KEY (tenant_id, session_id)
    REFERENCES solvex_enterprise.guest_workspace_sessions (tenant_id, id),
  CONSTRAINT guest_workspace_runs_problem_fk
    FOREIGN KEY (tenant_id, problem_record_id)
    REFERENCES solvex_enterprise.guest_workspace_problems (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS guest_workspace_runs_problem_created_idx
  ON solvex_enterprise.guest_workspace_runs (tenant_id, problem_record_id, created_at DESC);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'guest_workspace_sessions',
    'guest_workspace_problems',
    'guest_workspace_runs'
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
END $$;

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
    GRANT SELECT, INSERT, UPDATE (status, submission_count, run_count, last_seen_at)
      ON solvex_enterprise.guest_workspace_sessions TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_workspace_problems TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.guest_workspace_runs TO solvex_enterprise_runtime;
  END IF;
END $$;

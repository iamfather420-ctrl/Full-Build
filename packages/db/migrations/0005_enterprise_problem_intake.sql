-- Additive, enterprise-only intake persistence. This migration is reviewed source only;
-- it is NOT applied automatically and does not alter existing public tables.
CREATE SCHEMA IF NOT EXISTS solvex_enterprise;

CREATE TABLE IF NOT EXISTS solvex_enterprise.problem_submissions (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  submitted_by TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 20 AND 20000),
  industry TEXT NOT NULL CHECK (char_length(industry) BETWEEN 1 AND 120),
  constraints JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(constraints) = 'array'),
  status TEXT NOT NULL DEFAULT 'RECEIVED'
    CHECK (status IN ('RECEIVED','QUEUED','IN_REVIEW','BLOCKED','CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT problem_submissions_tenant_id_id_unique UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS problem_submissions_tenant_created_idx
  ON solvex_enterprise.problem_submissions (tenant_id, created_at DESC);

ALTER TABLE solvex_enterprise.problem_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.problem_submissions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS problem_submissions_tenant_isolation
  ON solvex_enterprise.problem_submissions;
CREATE POLICY problem_submissions_tenant_isolation
  ON solvex_enterprise.problem_submissions
  FOR ALL
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- The runtime role receives only schema usage and table DML. It must remain
-- a non-owner, non-superuser role with rolbypassrls=false.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.problem_submissions TO solvex_enterprise_runtime;
  END IF;
END $$;

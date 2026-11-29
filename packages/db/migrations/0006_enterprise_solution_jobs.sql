-- Tenant-isolated human review, solution-job queue, and per-stage evidence.
-- Additive only. This migration does not start workers or execute customer code.

CREATE TABLE IF NOT EXISTS solvex_enterprise.problem_reviews (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  problem_id UUID NOT NULL,
  reviewed_by TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('ACCEPT_FOR_ANALYSIS','RETURN_FOR_REVISION','CLOSE')),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT problem_reviews_tenant_problem_fk
    FOREIGN KEY (tenant_id, problem_id)
    REFERENCES solvex_enterprise.problem_submissions (tenant_id, id),
  CONSTRAINT problem_reviews_tenant_id_id_unique UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS problem_reviews_tenant_problem_created_idx
  ON solvex_enterprise.problem_reviews (tenant_id, problem_id, created_at DESC);

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_jobs (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  problem_id UUID NOT NULL,
  authorization_review_id UUID NOT NULL,
  created_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED','RUNNING','BLOCKED','FAILED','REVIEW_REQUIRED')),
  worker_id TEXT,
  worker_profile TEXT,
  source_sha256 TEXT CHECK (source_sha256 IS NULL OR source_sha256 ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  CONSTRAINT solution_jobs_tenant_problem_fk
    FOREIGN KEY (tenant_id, problem_id)
    REFERENCES solvex_enterprise.problem_submissions (tenant_id, id),
  CONSTRAINT solution_jobs_authorization_fk
    FOREIGN KEY (tenant_id, authorization_review_id)
    REFERENCES solvex_enterprise.problem_reviews (tenant_id, id),
  CONSTRAINT solution_jobs_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT solution_jobs_one_per_problem UNIQUE (tenant_id, problem_id)
);
CREATE INDEX IF NOT EXISTS solution_jobs_tenant_created_idx
  ON solvex_enterprise.solution_jobs (tenant_id, created_at DESC);

ALTER TABLE solvex_enterprise.solution_jobs
  DROP CONSTRAINT IF EXISTS solution_jobs_status_check;
ALTER TABLE solvex_enterprise.solution_jobs
  ADD CONSTRAINT solution_jobs_status_check
  CHECK (status IN ('QUEUED','RUNNING','BLOCKED','FAILED','REVIEW_REQUIRED','HUMAN_REVIEW_ACCEPTED','HUMAN_REVIEW_REJECTED'));

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_reviews (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  reviewed_by TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('ACCEPT_FOR_CUSTOMER_REVIEW','REJECT')),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT solution_job_reviews_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT solution_job_reviews_tenant_id_id_unique UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS solution_job_reviews_tenant_job_created_idx
  ON solvex_enterprise.solution_job_reviews (tenant_id, solution_job_id, created_at DESC);

CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_stage_evidence (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  stage_number SMALLINT NOT NULL CHECK (stage_number BETWEEN 1 AND 21),
  stage_name TEXT NOT NULL CHECK (char_length(stage_name) BETWEEN 1 AND 160),
  status TEXT NOT NULL DEFAULT 'NOT_STARTED'
    CHECK (status IN ('NOT_STARTED','PASSED','FAILED','BLOCKED')),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  source_sha256 TEXT CHECK (source_sha256 IS NULL OR source_sha256 ~ '^[a-f0-9]{64}$'),
  customer_evidence JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(customer_evidence) = 'object'),
  reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 1200),
  recorded_at TIMESTAMPTZ,
  CONSTRAINT solution_job_stage_unique UNIQUE (tenant_id, solution_job_id, stage_number),
  CONSTRAINT solution_job_stage_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS solution_job_stage_tenant_job_idx
  ON solvex_enterprise.solution_job_stage_evidence (tenant_id, solution_job_id, stage_number);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'problem_reviews','solution_jobs','solution_job_reviews','solution_job_stage_evidence'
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
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.problem_reviews TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_jobs TO solvex_enterprise_runtime;
    GRANT UPDATE (status, worker_id, worker_profile, source_sha256, started_at, finished_at)
      ON solvex_enterprise.solution_jobs TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_reviews TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_runtime;
    GRANT UPDATE (status, duration_ms, source_sha256, customer_evidence, reason, recorded_at)
      ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_runtime;
    GRANT UPDATE (status, updated_at) ON solvex_enterprise.problem_submissions TO solvex_enterprise_runtime;
  END IF;
END $$;

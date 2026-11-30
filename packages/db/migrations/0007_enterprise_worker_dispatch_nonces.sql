-- One-time replay protection for signed enterprise worker dispatches.
-- Additive only. Does not create roles, apply itself, or enable worker execution.
CREATE TABLE IF NOT EXISTS solvex_enterprise.worker_dispatch_nonces (
  tenant_id TEXT NOT NULL,
  nonce_sha256 TEXT NOT NULL CHECK (nonce_sha256 ~ '^[a-f0-9]{64}$'),
  solution_job_id UUID NOT NULL,
  worker_id TEXT NOT NULL CHECK (char_length(worker_id) BETWEEN 1 AND 160),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT worker_dispatch_nonces_tenant_nonce_pk PRIMARY KEY (tenant_id, nonce_sha256),
  CONSTRAINT worker_dispatch_nonces_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS worker_dispatch_nonces_expiry_idx
  ON solvex_enterprise.worker_dispatch_nonces (expires_at);

ALTER TABLE solvex_enterprise.worker_dispatch_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.worker_dispatch_nonces FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS worker_dispatch_nonces_tenant_isolation
  ON solvex_enterprise.worker_dispatch_nonces;
CREATE POLICY worker_dispatch_nonces_tenant_isolation
  ON solvex_enterprise.worker_dispatch_nonces
  FOR ALL
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = 'solvex_enterprise_worker'
         AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'solvex_enterprise_worker must be LOGIN, non-superuser, non-BYPASSRLS, and unable to create roles';
    END IF;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_worker;
    GRANT SELECT, INSERT ON solvex_enterprise.worker_dispatch_nonces TO solvex_enterprise_worker;
    GRANT SELECT ON solvex_enterprise.solution_jobs TO solvex_enterprise_worker;
    GRANT UPDATE (status, worker_id, worker_profile, source_sha256, started_at, finished_at)
      ON solvex_enterprise.solution_jobs TO solvex_enterprise_worker;
    GRANT SELECT ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_worker;
    GRANT UPDATE (status, duration_ms, source_sha256, customer_evidence, reason, recorded_at)
      ON solvex_enterprise.solution_job_stage_evidence TO solvex_enterprise_worker;
  END IF;
END $$;

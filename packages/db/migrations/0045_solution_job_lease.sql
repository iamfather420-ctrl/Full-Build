-- Lease/fencing/reaper + Stage 22 reconciler (2027-01-02 audit fix).
-- Prepared only; apply after 0043/0044. Code is best-effort until this
-- lands (lease acquire/renew caught, reaper/reconciler degraded).
-- Re-run safe: IF NOT EXISTS / CREATE OR REPLACE / ON CONFLICT throughout.
ALTER TABLE solvex_enterprise.solution_jobs
  ADD COLUMN IF NOT EXISTS lease_owner TEXT,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lease_fencing_token BIGINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS solution_jobs_lease_expiry_idx
  ON solvex_enterprise.solution_jobs (lease_expires_at)
  WHERE status = 'RUNNING';
GRANT UPDATE (lease_owner, lease_expires_at, lease_fencing_token, last_heartbeat_at)
  ON TABLE solvex_enterprise.solution_jobs TO solvex_enterprise_worker;

-- Cross-tenant reaper: expired RUNNING jobs -> BLOCKED, fencing token
-- bumped so a stale worker's renew/write predicates no longer match.
-- Never marks work passed, never deletes receipts. NULL lease falls back
-- to heartbeat/started_at staleness (pre-0045 rows); NULL started_at AND
-- NULL heartbeat rows are reaped only if created >1h ago.
CREATE OR REPLACE FUNCTION solvex_enterprise.reap_expired_solution_jobs(p_limit INTEGER DEFAULT 50)
RETURNS TABLE (tenant_id TEXT, job_id UUID, fencing_token BIGINT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = solvex_enterprise, pg_temp AS $$
BEGIN
  RETURN QUERY
  WITH expired AS (
    SELECT j.tenant_id, j.id FROM solvex_enterprise.solution_jobs j
     WHERE j.status = 'RUNNING'
       AND COALESCE(j.lease_expires_at,
                    COALESCE(j.last_heartbeat_at, j.started_at) + INTERVAL '30 minutes',
                    j.created_at + INTERVAL '1 hour') < NOW()
     ORDER BY j.created_at LIMIT LEAST(GREATEST(p_limit,1),500)
     FOR UPDATE SKIP LOCKED
  )
  UPDATE solvex_enterprise.solution_jobs j
     SET status='BLOCKED', finished_at=NOW(), lease_owner=NULL,
         lease_expires_at=NULL, lease_fencing_token=j.lease_fencing_token+1
    FROM expired e WHERE j.tenant_id=e.tenant_id AND j.id=e.id AND j.status='RUNNING'
  RETURNING j.tenant_id, j.id, j.lease_fencing_token;
END $$;
ALTER FUNCTION solvex_enterprise.reap_expired_solution_jobs(INTEGER) OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.reap_expired_solution_jobs(INTEGER) FROM PUBLIC, solvex_enterprise_worker;
GRANT EXECUTE ON FUNCTION solvex_enterprise.reap_expired_solution_jobs(INTEGER)
  TO solvex_enterprise_runtime;

-- Stage 22 reconciler candidates: terminal jobs with no stage22 row for
-- their source. Read-only; caller runs ensureStage22ForVerifiedJob per row
-- under that tenant's context (idempotent upsert, migration 0043).
CREATE OR REPLACE FUNCTION solvex_enterprise.list_stage22_reconcile_candidates(p_limit INTEGER DEFAULT 50)
RETURNS TABLE (tenant_id TEXT, job_id UUID, source_sha256 TEXT, status TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = solvex_enterprise, pg_temp AS $$
  SELECT j.tenant_id, j.id, j.source_sha256, j.status
    FROM solvex_enterprise.solution_jobs j
   WHERE j.status IN ('REVIEW_REQUIRED','HUMAN_REVIEW_ACCEPTED','BLOCKED','FAILED')
     AND j.source_sha256 ~ '^[a-f0-9]{64}$'
     AND NOT EXISTS (SELECT 1 FROM solvex_enterprise.stage22_products p
                      WHERE p.tenant_id=j.tenant_id AND p.solution_job_id=j.id
                        AND p.source_sha256=j.source_sha256)
   ORDER BY j.created_at LIMIT LEAST(GREATEST(p_limit,1),500)
$$;
ALTER FUNCTION solvex_enterprise.list_stage22_reconcile_candidates(INTEGER) OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.list_stage22_reconcile_candidates(INTEGER) FROM PUBLIC, solvex_enterprise_worker;
GRANT EXECUTE ON FUNCTION solvex_enterprise.list_stage22_reconcile_candidates(INTEGER)
  TO solvex_enterprise_runtime;

INSERT INTO solvex_enterprise.migration_ledger (migration_name, evidence)
VALUES ('0045_solution_job_lease.sql','UNVERIFIED_BACKFILL_REQUIRED')
ON CONFLICT (migration_name) DO NOTHING;

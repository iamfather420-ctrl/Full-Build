-- Durable MMTI queue for independently scheduled customer and Daisy-system tracks.
-- Additive only. This migration does not enable guest execution or provision Docker.
CREATE TABLE IF NOT EXISTS solvex_enterprise.mmti_track_jobs (
 id UUID PRIMARY KEY, tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 160),
 track TEXT NOT NULL CHECK (track IN ('CUSTOMER_EXECUTION','RECURSIVE_MEMORY')),
 job_key TEXT NOT NULL CHECK (char_length(job_key) BETWEEN 1 AND 180),
 payload JSONB NOT NULL CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)<=65536),
 result JSONB CHECK (result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)<=65536)),
 status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED')),
 attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count>=0),
 max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
 available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), lease_owner TEXT, lease_expires_at TIMESTAMPTZ,
 last_error_code TEXT CHECK (last_error_code IS NULL OR char_length(last_error_code)<=120),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), finished_at TIMESTAMPTZ,
 CONSTRAINT mmti_track_tenant_boundary CHECK (
  (track='RECURSIVE_MEMORY' AND tenant_id='daisy-system') OR
  (track='CUSTOMER_EXECUTION' AND tenant_id<>'daisy-system')),
 CONSTRAINT mmti_track_jobs_idempotency UNIQUE (tenant_id,track,job_key),
 CONSTRAINT mmti_track_jobs_lease_consistency CHECK (
  (status='RUNNING' AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL) OR
  (status<>'RUNNING' AND lease_owner IS NULL AND lease_expires_at IS NULL))
);
ALTER TABLE solvex_enterprise.mmti_track_jobs
 ADD COLUMN IF NOT EXISTS result JSONB CHECK (result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)<=65536));
CREATE INDEX IF NOT EXISTS mmti_track_jobs_claim_idx ON solvex_enterprise.mmti_track_jobs
 (tenant_id,track,available_at,created_at) WHERE status='QUEUED';
CREATE INDEX IF NOT EXISTS mmti_track_jobs_expired_lease_idx ON solvex_enterprise.mmti_track_jobs
 (tenant_id,track,lease_expires_at) WHERE status='RUNNING';
REVOKE ALL ON solvex_enterprise.mmti_track_jobs FROM PUBLIC;
ALTER TABLE solvex_enterprise.mmti_track_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.mmti_track_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mmti_track_jobs_tenant_isolation ON solvex_enterprise.mmti_track_jobs;
CREATE POLICY mmti_track_jobs_tenant_isolation ON solvex_enterprise.mmti_track_jobs
 FOR ALL USING (tenant_id=current_setting('app.tenant_id',true))
 WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
-- Dedicated worker role may claim across customer tenants, but can never read or write Daisy's system-memory partition.
DROP POLICY IF EXISTS mmti_customer_dispatch_worker ON solvex_enterprise.mmti_track_jobs;
CREATE POLICY mmti_customer_dispatch_worker ON solvex_enterprise.mmti_track_jobs
 FOR ALL TO PUBLIC USING (current_user='solvex_enterprise_worker' AND track='CUSTOMER_EXECUTION') WITH CHECK (current_user='solvex_enterprise_worker' AND track='CUSTOMER_EXECUTION');
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='solvex_enterprise_runtime') THEN
  GRANT SELECT,INSERT ON solvex_enterprise.mmti_track_jobs TO solvex_enterprise_runtime;
  GRANT UPDATE (status,attempt_count,available_at,lease_owner,lease_expires_at,last_error_code,updated_at,finished_at,result,payload)
   ON solvex_enterprise.mmti_track_jobs TO solvex_enterprise_runtime;
 END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='solvex_enterprise_worker') THEN
  GRANT SELECT ON solvex_enterprise.mmti_track_jobs TO solvex_enterprise_worker;
  GRANT UPDATE (status,attempt_count,available_at,lease_owner,lease_expires_at,last_error_code,updated_at,finished_at,result,payload)
   ON solvex_enterprise.mmti_track_jobs TO solvex_enterprise_worker;
 END IF;
END $$;

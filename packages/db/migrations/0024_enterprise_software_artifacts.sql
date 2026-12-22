-- General typed software artifacts are private candidates until independently verified.
CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_software_artifacts (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  artifact_id UUID NOT NULL,
  manifest JSONB NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  object_key TEXT NOT NULL CHECK (char_length(object_key) BETWEEN 1 AND 512),
  storage_profile TEXT NOT NULL CHECK (char_length(storage_profile) BETWEEN 1 AND 128),
  artifact_sha256 TEXT NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  content_type TEXT NOT NULL CHECK (content_type IN ('application/zip','application/octet-stream','application/json')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT solution_job_software_artifacts_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT solution_job_software_artifacts_artifact_unique
    UNIQUE (tenant_id, artifact_id),
  CONSTRAINT solution_job_software_artifacts_job_unique
    UNIQUE (tenant_id, solution_job_id)
);
CREATE INDEX IF NOT EXISTS solution_job_software_artifacts_created_idx
  ON solvex_enterprise.solution_job_software_artifacts (tenant_id, created_at);
ALTER TABLE solvex_enterprise.solution_job_software_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.solution_job_software_artifacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS solution_job_software_artifacts_tenant_isolation
  ON solvex_enterprise.solution_job_software_artifacts;
CREATE POLICY solution_job_software_artifacts_tenant_isolation
  ON solvex_enterprise.solution_job_software_artifacts
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- Clear the legacy schema default ACL from this new relation before adding
-- the narrow runtime grant. REVOKE from PUBLIC alone does not remove grants
-- inherited from the owner's ALTER DEFAULT PRIVILEGES configuration.
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.solution_job_software_artifacts
  FROM PUBLIC,
       solvex_enterprise_runtime,
       solvex_enterprise_worker,
       solvex_enterprise_verifier,
       solvex_enterprise_dispatch_control,
       solvex_enterprise_verifier_control;
GRANT SELECT, INSERT ON TABLE solvex_enterprise.solution_job_software_artifacts
  TO solvex_enterprise_runtime;

DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class
     WHERE oid = 'solvex_enterprise.solution_job_software_artifacts'::regclass
       AND relrowsecurity AND relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Software artifact metadata must enforce tenant RLS.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'solvex_enterprise'
       AND tablename = 'solution_job_software_artifacts'
       AND policyname = 'solution_job_software_artifacts_tenant_isolation'
       AND cmd = 'ALL'
       AND qual LIKE '%app.tenant_id%'
       AND with_check LIKE '%app.tenant_id%'
  ) THEN
    RAISE EXCEPTION 'Software artifact metadata tenant isolation policy is missing or incomplete.';
  END IF;

  IF NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_software_artifacts','SELECT')
     OR NOT has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_software_artifacts','INSERT')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_software_artifacts','UPDATE')
     OR has_table_privilege('solvex_enterprise_runtime','solvex_enterprise.solution_job_software_artifacts','DELETE')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_software_artifacts','SELECT')
     OR has_table_privilege('solvex_enterprise_worker','solvex_enterprise.solution_job_software_artifacts','INSERT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_software_artifacts','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier','solvex_enterprise.solution_job_software_artifacts','INSERT')
     OR has_table_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.solution_job_software_artifacts','SELECT')
     OR has_table_privilege('solvex_enterprise_dispatch_control','solvex_enterprise.solution_job_software_artifacts','INSERT')
     OR has_table_privilege('solvex_enterprise_verifier_control','solvex_enterprise.solution_job_software_artifacts','SELECT')
     OR has_table_privilege('solvex_enterprise_verifier_control','solvex_enterprise.solution_job_software_artifacts','INSERT') THEN
    RAISE EXCEPTION 'Software artifact metadata privileges are missing or overbroad.';
  END IF;
END
$verify$;

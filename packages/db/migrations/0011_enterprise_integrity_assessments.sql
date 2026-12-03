-- Persist verifier integrity assessments without conflating them with signed factual verification.
CREATE TABLE IF NOT EXISTS solvex_enterprise.solution_job_integrity_assessments (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  verifier_id TEXT NOT NULL CHECK (char_length(verifier_id) BETWEEN 1 AND 160),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_bundle_sha256 TEXT NOT NULL CHECK (evidence_bundle_sha256 ~ '^[a-f0-9]{64}$'),
  assessment_state TEXT NOT NULL CHECK (assessment_state IN ('ASSESSMENT_COMPLETE','ASSESSMENT_BLOCKED')),
  integrity_verdict TEXT NOT NULL CHECK (integrity_verdict IN ('VERIFIED','FAILED')),
  factual_verdict TEXT NOT NULL CHECK (factual_verdict = 'UNVERIFIED'),
  release_authorization TEXT NOT NULL CHECK (release_authorization = 'BLOCKED'),
  attestation TEXT NOT NULL CHECK (attestation = 'NOT_ISSUED'),
  assessment JSONB NOT NULL CHECK (jsonb_typeof(assessment) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT solution_job_integrity_assessments_one_per_bundle
    UNIQUE (tenant_id, solution_job_id, evidence_bundle_sha256, verifier_id),
  CONSTRAINT solution_job_integrity_assessments_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id)
);

ALTER TABLE solvex_enterprise.solution_job_integrity_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.solution_job_integrity_assessments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS solution_job_integrity_assessments_tenant_isolation
  ON solvex_enterprise.solution_job_integrity_assessments;
CREATE POLICY solution_job_integrity_assessments_tenant_isolation
  ON solvex_enterprise.solution_job_integrity_assessments
  FOR ALL
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
GRANT SELECT, INSERT ON solvex_enterprise.solution_job_integrity_assessments
  TO solvex_enterprise_runtime;

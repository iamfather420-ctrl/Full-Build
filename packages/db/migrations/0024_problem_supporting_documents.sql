-- Private supporting documents are attached to an existing tenant-owned problem.
ALTER TABLE solvex_enterprise.problem_submissions
  ADD COLUMN IF NOT EXISTS expected_outcome TEXT
  CHECK (expected_outcome IS NULL OR char_length(expected_outcome) <= 4000);

CREATE TABLE IF NOT EXISTS solvex_enterprise.problem_supporting_documents (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  problem_id UUID NOT NULL,
  original_filename TEXT NOT NULL CHECK (char_length(original_filename) BETWEEN 1 AND 180),
  detected_mime_type TEXT NOT NULL CHECK (detected_mime_type IN ('application/pdf','application/json','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','text/csv','image/png','image/jpeg','image/webp')),
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 5242880),
  original_sha256 TEXT NOT NULL CHECK (original_sha256 ~ '^[a-f0-9]{64}$'),
  original_storage_key TEXT NOT NULL,
  extraction_status TEXT NOT NULL CHECK (extraction_status IN ('UPLOADED','EXTRACTING','EXTRACTED','EXTRACTION_FAILED','UNSUPPORTED')),
  extracted_storage_key TEXT,
  extracted_sha256 TEXT CHECK (extracted_sha256 IS NULL OR extracted_sha256 ~ '^[a-f0-9]{64}
  extraction_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  CONSTRAINT problem_supporting_documents_problem_fk FOREIGN KEY (tenant_id, problem_id)
    REFERENCES solvex_enterprise.problem_submissions(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT problem_supporting_documents_tenant_id_id_unique UNIQUE (tenant_id, problem_id, id),
  CONSTRAINT problem_supporting_documents_job_fk FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS problem_supporting_documents_problem_idx
  ON solvex_enterprise.problem_supporting_documents (tenant_id, problem_id, created_at);
CREATE INDEX IF NOT EXISTS problem_supporting_documents_job_idx
  ON solvex_enterprise.problem_supporting_documents (tenant_id, solution_job_id)
  WHERE solution_job_id IS NOT NULL;
REVOKE ALL ON solvex_enterprise.problem_supporting_documents FROM PUBLIC;
ALTER TABLE solvex_enterprise.problem_supporting_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.problem_supporting_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS problem_supporting_documents_tenant_isolation ON solvex_enterprise.problem_supporting_documents;
CREATE POLICY problem_supporting_documents_tenant_isolation ON solvex_enterprise.problem_supporting_documents
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT SELECT, INSERT ON solvex_enterprise.problem_supporting_documents TO solvex_enterprise_runtime;
    GRANT UPDATE (solution_job_id) ON solvex_enterprise.problem_supporting_documents TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    GRANT SELECT ON solvex_enterprise.problem_supporting_documents TO solvex_enterprise_worker;
  END IF;
END $$;
),
  solution_job_id UUID,
  extraction_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  CONSTRAINT problem_supporting_documents_problem_fk FOREIGN KEY (tenant_id, problem_id)
    REFERENCES solvex_enterprise.problem_submissions(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT problem_supporting_documents_tenant_id_id_unique UNIQUE (tenant_id, problem_id, id)
);
CREATE INDEX IF NOT EXISTS problem_supporting_documents_problem_idx
  ON solvex_enterprise.problem_supporting_documents (tenant_id, problem_id, created_at);
REVOKE ALL ON solvex_enterprise.problem_supporting_documents FROM PUBLIC;
ALTER TABLE solvex_enterprise.problem_supporting_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.problem_supporting_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS problem_supporting_documents_tenant_isolation ON solvex_enterprise.problem_supporting_documents;
CREATE POLICY problem_supporting_documents_tenant_isolation ON solvex_enterprise.problem_supporting_documents
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT SELECT, INSERT ON solvex_enterprise.problem_supporting_documents TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    GRANT SELECT ON solvex_enterprise.problem_supporting_documents TO solvex_enterprise_worker;
  END IF;
END $$;

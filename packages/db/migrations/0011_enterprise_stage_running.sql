-- Add an explicit in-progress state so the customer terminal can show
-- the exact stage currently executing. Completion still requires a receipt.
ALTER TABLE solvex_enterprise.solution_job_stage_evidence
  DROP CONSTRAINT IF EXISTS solution_job_stage_evidence_status_check;
ALTER TABLE solvex_enterprise.solution_job_stage_evidence
  ADD CONSTRAINT solution_job_stage_evidence_status_check
  CHECK (status IN ('NOT_STARTED','RUNNING','PASSED','FAILED','BLOCKED'));

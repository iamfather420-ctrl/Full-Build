-- Keep the persisted stage lifecycle consistent with the worker's ordered execution.
-- Stage rows transition NOT_STARTED -> RUNNING -> PASSED/FAILED/BLOCKED.
-- Additive: existing receipts and job state are not rewritten.
ALTER TABLE solvex_enterprise.solution_job_stage_evidence
  DROP CONSTRAINT IF EXISTS solution_job_stage_evidence_status_check;

ALTER TABLE solvex_enterprise.solution_job_stage_evidence
  ADD CONSTRAINT solution_job_stage_evidence_status_check
  CHECK (status IN ('NOT_STARTED','RUNNING','PASSED','FAILED','BLOCKED'));

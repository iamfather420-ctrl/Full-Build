-- Allow a tenant submitter to create a controlled sandbox job without an ACCEPT_FOR_ANALYSIS review.
-- This does not grant purchase, publication, delivery, or production execution authority.
ALTER TABLE solvex_enterprise.solution_jobs
  ALTER COLUMN authorization_review_id DROP NOT NULL;

ALTER TABLE solvex_enterprise.solution_jobs
  ADD COLUMN IF NOT EXISTS creation_mode TEXT NOT NULL DEFAULT 'LEGACY_REVIEWED_SANDBOX';

ALTER TABLE solvex_enterprise.solution_jobs
  ALTER COLUMN creation_mode SET DEFAULT 'CUSTOMER_SELF_SERVICE_SANDBOX';

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'solution_jobs_creation_mode_check'
       AND conrelid = 'solvex_enterprise.solution_jobs'::regclass
  ) THEN
    ALTER TABLE solvex_enterprise.solution_jobs
      ADD CONSTRAINT solution_jobs_creation_mode_check
      CHECK (creation_mode IN ('LEGACY_REVIEWED_SANDBOX','CUSTOMER_SELF_SERVICE_SANDBOX'));
  END IF;
END
$migration$;

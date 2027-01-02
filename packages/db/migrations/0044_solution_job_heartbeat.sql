-- Phase 4 wiring audit (2027-01-01): enterprise solution jobs had no
-- lease/heartbeat/reaper. A worker crash left a job RUNNING forever
-- (106 expired dispatch nonces, no proven completion, in production).
-- Prepared only; apply with 0043 before relying on the reaper route.
-- Code is best-effort until this lands (heartbeat update is caught, the
-- reaper falls back to started_at semantics in its predicate via COALESCE
-- once the column exists; the route returns 503 before that).

ALTER TABLE solvex_enterprise.solution_jobs
  ADD COLUMN IF NOT EXISTS last_heartbeat_at timestamptz;

-- Worker updates heartbeat on each stage start (column-scoped grant,
-- tenant RLS unchanged). Runtime reaps stale RUNNING jobs to BLOCKED.
GRANT UPDATE (last_heartbeat_at)
  ON TABLE solvex_enterprise.solution_jobs TO solvex_enterprise_worker;

INSERT INTO solvex_enterprise.migration_ledger (migration_name, evidence)
VALUES ('0044_solution_job_heartbeat.sql', 'UNVERIFIED_BACKFILL_REQUIRED')
ON CONFLICT (migration_name) DO NOTHING;

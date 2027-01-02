-- Migration re-run safety (2027-01-02 audit fix).
-- Safe re-run contract: applying 0041..0046 in order, any number of
-- times, ends in the same state. 0041 alone is NOT safe to re-run in
-- isolation after 0043 (its REVOKE strips 0043 grants); always re-run
-- the full ordered sequence through this file, which re-asserts them.
-- Prefer scripts/apply_enterprise_migrations.ts, which skips ledger-
-- recorded migrations with matching SHA-256 and wraps each in a txn.
-- No non-transactional statements (no CREATE INDEX CONCURRENTLY).
GRANT SELECT, INSERT, UPDATE ON TABLE solvex_enterprise.stage22_products
  TO solvex_enterprise_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE solvex_enterprise.stage22_products
  TO solvex_enterprise_worker;
ALTER TABLE solvex_enterprise.stage22_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.stage22_products FORCE ROW LEVEL SECURITY;
GRANT UPDATE (last_heartbeat_at) ON TABLE solvex_enterprise.solution_jobs
  TO solvex_enterprise_worker;
INSERT INTO solvex_enterprise.migration_ledger (migration_name, evidence)
VALUES ('0046_migration_rerun_safety.sql','UNVERIFIED_BACKFILL_REQUIRED'),
       ('0045_solution_job_lease.sql','UNVERIFIED_BACKFILL_REQUIRED')
ON CONFLICT (migration_name) DO NOTHING;

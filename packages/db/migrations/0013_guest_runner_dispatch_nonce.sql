-- One-time signed guest-run dispatch replay protection.
-- Apply only after migration 0012_guest_pre_purchase_isolation.sql.
ALTER TABLE solvex_enterprise.guest_test_runs
  ADD COLUMN IF NOT EXISTS dispatch_nonce_sha256 CHAR(64);

DO $
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'solvex_enterprise.guest_test_runs'::regclass
       AND conname = 'guest_test_runs_dispatch_nonce_sha256_check'
  ) THEN
    ALTER TABLE solvex_enterprise.guest_test_runs
      ADD CONSTRAINT guest_test_runs_dispatch_nonce_sha256_check
      CHECK (dispatch_nonce_sha256 IS NULL OR dispatch_nonce_sha256 ~ '^[a-f0-9]{64}

CREATE UNIQUE INDEX IF NOT EXISTS guest_test_runs_dispatch_nonce_unique
  ON solvex_enterprise.guest_test_runs (dispatch_nonce_sha256)
  WHERE dispatch_nonce_sha256 IS NOT NULL;

-- The guest runner can consume a queued run and persist its execution receipt,
-- but cannot create sessions, change tenant identity, or authorize purchases.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = 'solvex_enterprise_worker'
         AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'solvex_enterprise_worker must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
    END IF;
    GRANT UPDATE (status, started_at, finished_at, receipt, dispatch_nonce_sha256)
      ON solvex_enterprise.guest_test_runs TO solvex_enterprise_worker;
    GRANT SELECT ON solvex_enterprise.guest_test_sessions TO solvex_enterprise_worker;
  END IF;
END $$;
);
  END IF;
END $;

CREATE UNIQUE INDEX IF NOT EXISTS guest_test_runs_dispatch_nonce_unique
  ON solvex_enterprise.guest_test_runs (dispatch_nonce_sha256)
  WHERE dispatch_nonce_sha256 IS NOT NULL;

-- The guest runner can consume a queued run and persist its execution receipt,
-- but cannot create sessions, change tenant identity, or authorize purchases.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
       WHERE rolname = 'solvex_enterprise_worker'
         AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'solvex_enterprise_worker must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
    END IF;
    GRANT UPDATE (status, started_at, finished_at, receipt, dispatch_nonce_sha256)
      ON solvex_enterprise.guest_test_runs TO solvex_enterprise_worker;
    GRANT SELECT ON solvex_enterprise.guest_test_sessions TO solvex_enterprise_worker;
  END IF;
END $$;

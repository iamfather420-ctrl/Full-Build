-- Bind a public storefront product to one exact, privately stored JIT artifact.
-- Only approved bindings are readable by the enterprise runtime. No product is
-- approved by this migration; approval remains an explicit owner-controlled action.

CREATE TABLE IF NOT EXISTS solvex_enterprise.guest_test_catalog_bindings (
  product_id UUID PRIMARY KEY
    REFERENCES storefront.products(id) ON DELETE RESTRICT,
  source_tenant_id TEXT NOT NULL
    CHECK (source_tenant_id LIKE 'tenant:%' AND char_length(source_tenant_id) <= 128),
  artifact_sha256 CHAR(64) NOT NULL
    CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  artifact_object_key TEXT NOT NULL
    CHECK (
      char_length(artifact_object_key) BETWEEN 1 AND 1024
      AND artifact_object_key !~ '(^/|(^|/)\\.\\.?(/|$))'
      AND position(chr(92) in artifact_object_key) = 0
    ),
  artifact_format TEXT NOT NULL
    CHECK (artifact_format = 'quickjs-function-body-v1'),
  runtime_policy_sha256 CHAR(64) NOT NULL
    CHECK (runtime_policy_sha256 ~ '^[a-f0-9]{64}$'),
  approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending','approved','rejected','revoked')),
  approved_at TIMESTAMPTZ,
  approved_by TEXT,
  revoked_at TIMESTAMPTZ,
  max_guest_runs INTEGER NOT NULL DEFAULT 3
    CHECK (max_guest_runs BETWEEN 1 AND 20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT guest_test_catalog_artifact_unique UNIQUE (artifact_sha256),
  CONSTRAINT guest_test_catalog_approval_consistency CHECK (
    (approval_status <> 'approved'
      OR (approved_at IS NOT NULL AND approved_by IS NOT NULL AND revoked_at IS NULL))
    AND (approval_status <> 'revoked' OR revoked_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS guest_test_catalog_approved_idx
  ON solvex_enterprise.guest_test_catalog_bindings (approval_status, product_id);

ALTER TABLE solvex_enterprise.guest_test_catalog_bindings
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE solvex_enterprise.guest_test_catalog_bindings
  FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS guest_test_catalog_runtime_approved
  ON solvex_enterprise.guest_test_catalog_bindings;
CREATE POLICY guest_test_catalog_runtime_approved
  ON solvex_enterprise.guest_test_catalog_bindings
  FOR SELECT TO solvex_enterprise_runtime
  USING (approval_status = 'approved' AND revoked_at IS NULL);
DROP POLICY IF EXISTS guest_test_catalog_worker_approved
  ON solvex_enterprise.guest_test_catalog_bindings;
CREATE POLICY guest_test_catalog_worker_approved
  ON solvex_enterprise.guest_test_catalog_bindings
  FOR SELECT TO solvex_enterprise_worker
  USING (approval_status = 'approved' AND revoked_at IS NULL);

REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_test_catalog_bindings
  FROM PUBLIC, solvex_enterprise_runtime, solvex_enterprise_worker;
GRANT SELECT ON solvex_enterprise.guest_test_catalog_bindings
  TO solvex_enterprise_runtime, solvex_enterprise_worker;

-- Runtime may check whether a mapped storefront product is active, but cannot
-- modify any storefront listing or read unrelated product columns.
GRANT USAGE ON SCHEMA storefront TO solvex_enterprise_runtime;
GRANT SELECT (id, sku, name, is_active)
  ON storefront.products TO solvex_enterprise_runtime, solvex_enterprise_worker;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname IN ('solvex_enterprise_runtime','solvex_enterprise_worker')
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'Guest catalog roles must remain LOGIN, NOSUPERUSER, NOBYPASSRLS, and NOCREATEROLE';
  END IF;
END
$$;

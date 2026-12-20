-- SOLVEX authoritative marketplace candidates and public catalog projection.
-- Apply only after the reviewed enterprise migrations 0005-0009 are reconciled.
-- This migration does not promote products or authorize execution.

CREATE TABLE IF NOT EXISTS solvex_enterprise.marketplace_listing_candidates (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  solution_job_id UUID NOT NULL,
  problem_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 20 AND 20000),
  category TEXT NOT NULL CHECK (char_length(category) BETWEEN 1 AND 120),
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_bundle_sha256 TEXT NOT NULL CHECK (evidence_bundle_sha256 ~ '^[a-f0-9]{64}$'),
  verifier_attestation_id UUID NOT NULL,
  verification_scope TEXT NOT NULL CHECK (verification_scope IN ('INTEGRITY_ONLY')),
  product_correctness_state TEXT NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (product_correctness_state IN ('UNVERIFIED','VERIFIED','REJECTED')),
  status TEXT NOT NULL DEFAULT 'DRAFT_PENDING_PRODUCT_VERIFICATION'
    CHECK (status IN ('DRAFT_PENDING_PRODUCT_VERIFICATION','DRAFT_READY','PUBLISHED','WITHDRAWN')),
  price_cents BIGINT CHECK (price_cents IS NULL OR price_cents BETWEEN 1 AND 1000000000),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  published_by TEXT,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marketplace_candidates_one_per_job UNIQUE (tenant_id, solution_job_id),
  CONSTRAINT marketplace_candidates_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT marketplace_candidates_job_fk
    FOREIGN KEY (tenant_id, solution_job_id)
    REFERENCES solvex_enterprise.solution_jobs (tenant_id, id),
  CONSTRAINT marketplace_candidates_problem_fk
    FOREIGN KEY (tenant_id, problem_id)
    REFERENCES solvex_enterprise.problem_submissions (tenant_id, id),
  CONSTRAINT marketplace_candidates_verification_fk
    FOREIGN KEY (tenant_id, verifier_attestation_id)
    REFERENCES solvex_enterprise.solution_job_verifications (tenant_id, id),
  CONSTRAINT marketplace_candidates_publication_fields_check CHECK (
    (status = 'PUBLISHED' AND published_by IS NOT NULL AND published_at IS NOT NULL
      AND product_correctness_state = 'VERIFIED' AND price_cents IS NOT NULL)
    OR
    (status <> 'PUBLISHED' AND published_by IS NULL AND published_at IS NULL)
  )
);

ALTER TABLE solvex_enterprise.marketplace_listing_candidates
  DROP CONSTRAINT IF EXISTS marketplace_listing_candidates_status_check;
ALTER TABLE solvex_enterprise.marketplace_listing_candidates
  ADD CONSTRAINT marketplace_listing_candidates_status_check
  CHECK (status IN ('DRAFT_PENDING_PRODUCT_VERIFICATION','DRAFT_READY','PUBLISHED','WITHDRAWN'));

CREATE INDEX IF NOT EXISTS marketplace_candidates_tenant_created_idx
  ON solvex_enterprise.marketplace_listing_candidates (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_candidates_public_catalog_idx
  ON solvex_enterprise.marketplace_listing_candidates (published_at DESC)
  WHERE status = 'PUBLISHED' AND product_correctness_state = 'VERIFIED';

CREATE TABLE IF NOT EXISTS solvex_enterprise.marketplace_listing_approvals (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  candidate_id UUID NOT NULL,
  reviewed_by TEXT NOT NULL CHECK (char_length(reviewed_by) BETWEEN 1 AND 160),
  reviewer_role TEXT NOT NULL CHECK (reviewer_role IN ('OWNER','ADMIN')),
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE_PUBLICATION','REJECT_PUBLICATION')),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marketplace_listing_approvals_one_per_candidate UNIQUE (tenant_id, candidate_id),
  CONSTRAINT marketplace_listing_approvals_candidate_fk
    FOREIGN KEY (tenant_id, candidate_id)
    REFERENCES solvex_enterprise.marketplace_listing_candidates (tenant_id, id)
);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'marketplace_listing_candidates',
    'marketplace_listing_approvals'
  ] LOOP
    EXECUTE format('ALTER TABLE solvex_enterprise.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE solvex_enterprise.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;

  REVOKE ALL ON solvex_enterprise.marketplace_listing_candidates FROM PUBLIC;
  REVOKE ALL ON solvex_enterprise.marketplace_listing_approvals FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    REVOKE ALL ON solvex_enterprise.marketplace_listing_candidates FROM solvex_enterprise_worker;
    REVOKE ALL ON solvex_enterprise.marketplace_listing_approvals FROM solvex_enterprise_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    REVOKE ALL ON solvex_enterprise.marketplace_listing_candidates FROM solvex_enterprise_verifier;
    REVOKE ALL ON solvex_enterprise.marketplace_listing_approvals FROM solvex_enterprise_verifier;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    REVOKE ALL PRIVILEGES ON solvex_enterprise.marketplace_listing_candidates
      FROM solvex_enterprise_runtime;
    REVOKE ALL PRIVILEGES ON solvex_enterprise.marketplace_listing_approvals
      FROM solvex_enterprise_runtime;
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.marketplace_listing_candidates
      TO solvex_enterprise_runtime;
    GRANT UPDATE (price_cents, currency, updated_at)
      ON solvex_enterprise.marketplace_listing_candidates TO solvex_enterprise_runtime;
    GRANT SELECT ON solvex_enterprise.marketplace_listing_approvals
      TO solvex_enterprise_runtime;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION solvex_enterprise.read_published_marketplace_catalog()
RETURNS TABLE (
  id UUID,
  slug TEXT,
  name TEXT,
  category TEXT,
  short_description TEXT,
  description TEXT,
  price_cents BIGINT,
  currency TEXT,
  artifact_sha256 TEXT,
  evidence_bundle_sha256 TEXT,
  published_at TIMESTAMPTZ,
  solution_job_id UUID
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
  SELECT c.id,
         'solvex-' || substr(c.id::text, 1, 8),
         c.title,
         c.category,
         left(c.description, 240),
         c.description,
         c.price_cents,
         c.currency,
         c.source_sha256,
         c.evidence_bundle_sha256,
         c.published_at,
         c.solution_job_id
    FROM solvex_enterprise.marketplace_listing_candidates c
   WHERE c.status = 'PUBLISHED'
     AND c.product_correctness_state = 'VERIFIED'
     AND c.price_cents IS NOT NULL
   ORDER BY c.published_at DESC, c.id
$$;

ALTER FUNCTION solvex_enterprise.read_published_marketplace_catalog() OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.read_published_marketplace_catalog() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.read_published_marketplace_catalog()
  TO solvex_enterprise_runtime;

-- Publication state is changed only through this database function. The API
-- supplies reviewer identity/role only after resolving the verified OIDC session.
CREATE OR REPLACE FUNCTION solvex_enterprise.approve_marketplace_listing(
  p_tenant_id TEXT,
  p_candidate_id UUID,
  p_reviewer_id TEXT,
  p_reviewer_role TEXT,
  p_notes TEXT
) RETURNS TABLE (
  id UUID,
  title TEXT,
  status TEXT,
  price_cents BIGINT,
  currency TEXT,
  published_at TIMESTAMPTZ,
  approval_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, solvex_enterprise
AS $$
DECLARE
  v_candidate_id UUID;
  v_approval_id UUID;
BEGIN
  IF p_tenant_id IS NULL OR p_tenant_id = ''
     OR p_reviewer_id IS NULL OR char_length(p_reviewer_id) NOT BETWEEN 1 AND 160
     OR upper(coalesce(p_reviewer_role,'')) NOT IN ('OWNER','ADMIN')
     OR p_notes IS NULL OR char_length(p_notes) > 2000 THEN
    RAISE EXCEPTION 'INVALID_PUBLICATION_APPROVAL';
  END IF;

  SELECT c.id INTO v_candidate_id
    FROM solvex_enterprise.marketplace_listing_candidates c
   WHERE c.tenant_id = p_tenant_id
     AND c.id = p_candidate_id
     AND c.status = 'DRAFT_READY'
     AND c.product_correctness_state = 'VERIFIED'
     AND c.price_cents IS NOT NULL
     AND c.price_cents > 0
   FOR UPDATE;

  IF v_candidate_id IS NULL THEN
    RAISE EXCEPTION 'PUBLICATION_BLOCKED_PRODUCT_VERIFICATION_OR_PRICE_REQUIRED';
  END IF;

  INSERT INTO solvex_enterprise.marketplace_listing_approvals
    (id, tenant_id, candidate_id, reviewed_by, reviewer_role, decision, notes)
  VALUES
    (gen_random_uuid(), p_tenant_id, v_candidate_id, p_reviewer_id,
     upper(p_reviewer_role), 'APPROVE_PUBLICATION', p_notes)
  RETURNING id INTO v_approval_id;

  RETURN QUERY
    UPDATE solvex_enterprise.marketplace_listing_candidates c
       SET status = 'PUBLISHED', published_by = p_reviewer_id,
           published_at = NOW(), updated_at = NOW()
     WHERE c.tenant_id = p_tenant_id AND c.id = v_candidate_id
    RETURNING c.id, c.title, c.status, c.price_cents, c.currency,
              c.published_at, v_approval_id;
END;
$$;

ALTER FUNCTION solvex_enterprise.approve_marketplace_listing(TEXT, UUID, TEXT, TEXT, TEXT)
  OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION solvex_enterprise.approve_marketplace_listing(TEXT, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solvex_enterprise.approve_marketplace_listing(TEXT, UUID, TEXT, TEXT, TEXT)
  TO solvex_enterprise_runtime;

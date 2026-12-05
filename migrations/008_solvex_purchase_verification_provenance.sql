-- Store the external verifier's provenance for each verified five-node purchase.
BEGIN;
ALTER TABLE solvex_enterprise.software_purchase_entitlements
  ADD COLUMN IF NOT EXISTS verification_source varchar(80),
  ADD COLUMN IF NOT EXISTS verification_evidence_sha256 char(64),
  ADD COLUMN IF NOT EXISTS verified_by varchar(200);

CREATE INDEX IF NOT EXISTS software_purchase_entitlements_verified_idx
  ON solvex_enterprise.software_purchase_entitlements(tenant_id, verified_at)
  WHERE status = 'VERIFIED' AND nodes_issued = false;
COMMIT;

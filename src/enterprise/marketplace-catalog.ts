import { randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";

export class MarketplaceCatalogUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "MarketplaceCatalogUnavailable"; }
}
export class MarketplaceCatalogConflict extends Error {
  constructor(message: string) { super(message); this.name = "MarketplaceCatalogConflict"; }
}

async function runtimeDatabase() {
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  if (!url) throw new MarketplaceCatalogUnavailable("Enterprise runtime database is not configured.");
  const { neon } = await import("@neondatabase/serverless");
  return neon(url);
}

/**
 * Idempotent completion-event consumer. The verifier attestation is integrity-only;
 * this creates a seller-side draft candidate, never a commercially verified product.
 */
export async function ensureMarketplaceCandidateFromVerifiedJob(input: {
  tenantId: string;
  jobId: string;
  attestationId: string;
}) {
  const sql = await runtimeDatabase();
  const rows = await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`,
    sql`
      WITH tenant_context AS MATERIALIZED (
        SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
      ),
      inserted AS (
        INSERT INTO solvex_enterprise.marketplace_listing_candidates
          (id, tenant_id, solution_job_id, problem_id, title, description, category,
           source_sha256, evidence_bundle_sha256, verifier_attestation_id,
           verification_scope, product_correctness_state, status)
        SELECT ${randomUUID()}::uuid, j.tenant_id, j.id, p.id, p.title, p.description,
               'Purpose-Built Business Software', j.source_sha256,
               v.evidence_bundle_sha256, v.id, 'INTEGRITY_ONLY', 'UNVERIFIED', 'DRAFT_READY'
          FROM solvex_enterprise.solution_jobs j
          JOIN solvex_enterprise.problem_submissions p
            ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
          JOIN solvex_enterprise.solution_job_artifacts a
            ON a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
           AND a.artifact_sha256 = j.source_sha256
          JOIN solvex_enterprise.solution_job_verifications v
            ON v.tenant_id = j.tenant_id AND v.solution_job_id = j.id
           AND v.id = ${input.attestationId}::uuid
           AND v.verdict = 'VERIFIED'
           AND v.source_sha256 = j.source_sha256
          CROSS JOIN tenant_context
         WHERE j.tenant_id = tenant_context.tenant_id
           AND j.id = ${input.jobId}::uuid
           AND j.status = 'REVIEW_REQUIRED'
           AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
                 WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                   AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
        ON CONFLICT (tenant_id, solution_job_id) DO NOTHING
        RETURNING id, tenant_id, solution_job_id, title, status,
                  product_correctness_state, verification_scope, created_at
      )
      SELECT * FROM inserted
      UNION ALL
      SELECT c.id, c.tenant_id, c.solution_job_id, c.title, c.status,
             c.product_correctness_state, c.verification_scope, c.created_at
        FROM solvex_enterprise.marketplace_listing_candidates c
        CROSS JOIN tenant_context
       WHERE c.tenant_id = tenant_context.tenant_id
         AND c.solution_job_id = ${input.jobId}::uuid
         AND NOT EXISTS (SELECT 1 FROM inserted)
      LIMIT 1
    `,
  );
  if (rows.length !== 1) {
    throw new MarketplaceCatalogConflict("Candidate creation requires the exact persisted verified attestation, source artifact, and all 21 passed stage receipts.");
  }
  return rows[0];
}

export async function listTenantMarketplaceCandidates(tenantId: string) {
  const sql = await runtimeDatabase();
  return withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`, sql`
    SELECT id, solution_job_id, problem_id, title, description, category,
           source_sha256, evidence_bundle_sha256, verification_scope,
           product_correctness_state, status, price_cents, currency, created_at, updated_at
      FROM solvex_enterprise.marketplace_listing_candidates
     WHERE tenant_id = ${tenantId}
     ORDER BY created_at DESC, id
  `);
}

export async function listPublishedMarketplaceCatalog() {
  const sql = await runtimeDatabase();
  return sql`SELECT * FROM solvex_enterprise.read_published_marketplace_catalog()`;
}

export async function setMarketplaceCandidatePrice(input: {
  tenantId: string; candidateId: string; priceCents: number; currency: string;
}) {
  if (!Number.isSafeInteger(input.priceCents) || input.priceCents < 1 || input.priceCents > 1_000_000_000) {
    throw new TypeError("priceCents must be a positive integer within the supported limit.");
  }
  const currency = input.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new TypeError("currency must be an ISO 4217 code.");
  const sql = await runtimeDatabase();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    UPDATE solvex_enterprise.marketplace_listing_candidates
       SET price_cents = ${input.priceCents}, currency = ${currency}, updated_at = NOW()
     WHERE tenant_id = ${input.tenantId}
       AND id = ${input.candidateId}::uuid
       AND status = 'DRAFT_READY'
    RETURNING id, title, price_cents, currency, product_correctness_state, status
  `);
  if (rows.length !== 1) throw new MarketplaceCatalogConflict("Candidate pricing update was not confirmed for this tenant.");
  return rows[0];
}

export async function approveMarketplaceCandidatePublication(input: {
  tenantId: string; candidateId: string; reviewerId: string; reviewerRole: string; notes: string;
}) {
  const role = input.reviewerRole.toUpperCase();
  if (!["OWNER", "ADMIN"].includes(role)) throw new MarketplaceCatalogConflict("OWNER or ADMIN publication approval is required.");
  const sql = await runtimeDatabase();
  const reviewId = randomUUID();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    WITH eligible AS MATERIALIZED (
      SELECT c.id, c.tenant_id
        FROM solvex_enterprise.marketplace_listing_candidates c
       WHERE c.tenant_id = ${input.tenantId}
         AND c.id = ${input.candidateId}::uuid
         AND c.status = 'DRAFT_READY'
         AND c.product_correctness_state = 'VERIFIED'
         AND c.price_cents IS NOT NULL
         AND c.price_cents > 0
       FOR UPDATE
    ),
    approval AS (
      INSERT INTO solvex_enterprise.marketplace_listing_approvals
        (id, tenant_id, candidate_id, reviewed_by, reviewer_role, decision, notes)
      SELECT ${reviewId}::uuid, eligible.tenant_id, eligible.id,
             ${input.reviewerId}, ${role}, 'APPROVE_PUBLICATION', ${input.notes}
        FROM eligible
      RETURNING id, tenant_id, candidate_id, reviewed_by, reviewer_role, created_at
    ),
    published AS (
      UPDATE solvex_enterprise.marketplace_listing_candidates c
         SET status = 'PUBLISHED', published_by = ${input.reviewerId},
             published_at = NOW(), updated_at = NOW()
        FROM approval
       WHERE c.tenant_id = approval.tenant_id AND c.id = approval.candidate_id
      RETURNING c.id, c.title, c.status, c.price_cents, c.currency, c.published_at
    )
    SELECT published.*, approval.id AS approval_id
      FROM published JOIN approval ON approval.candidate_id = published.id
  `);
  if (rows.length !== 1) {
    throw new MarketplaceCatalogConflict("Publication remains blocked until a separately verified product-correctness attestation and a server-set price exist.");
  }
  return rows[0];
}

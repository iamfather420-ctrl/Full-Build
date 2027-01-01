/**
 * Stage 22 product persistence: tenant-scoped record (migration 0041) +
 * private S3 artifact bytes via the existing EnterpriseArtifactStore.
 * Fail-closed: unconfigured DB/storage throws; a PASSED product is never
 * recorded without stored bytes read back with matching SHA-256.
 */
import { randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";
import { createS3EnterpriseArtifactStore, type EnterpriseArtifactStore } from "./artifact-store.js";
import type { Stage22Result } from "./stage22-product.js";

export class Stage22PersistenceUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "Stage22PersistenceUnavailable"; }
}

async function database() {
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  if (!url) throw new Stage22PersistenceUnavailable("SOLVEX_ENTERPRISE_DATABASE_URL is not configured.");
  const { neon } = await import("@neondatabase/serverless");
  return neon(url);
}

export interface Stage22ProductRecord {
  product_id: string; solution_job_id: string; problem_id: string;
  product_type: string; status: string; availability: string;
  release_authorization: string; source_sha256: string;
  artifact_sha256: string | null; bundle_sha256: string | null;
  object_key: string | null; size_bytes: number | null;
  manifest: Record<string, unknown>; provenance: Record<string, unknown>;
  sbom: Record<string, unknown>; independent_verification: Record<string, unknown>;
  functional_tests: unknown[]; security_tests: unknown[];
  failure_reason: string | null; created_at: string;
}

/** Store PASSED product bytes, read them back, then record. Order matters. */
export async function persistStage22Product(input: {
  tenantId: string; jobId: string; problemId: string; sourceSha256: string;
  result: Extract<Stage22Result, { status: "PASSED" }>;
  store?: EnterpriseArtifactStore;
}): Promise<Stage22ProductRecord> {
  const store = input.store ?? createS3EnterpriseArtifactStore();
  const stored = await store.put({
    tenantId: input.tenantId, jobId: input.jobId,
    content: input.result.artifactBytes, contentType: "application/zip",
  });
  // Readback with digest verification (store.get enforces expectedSha256).
  const back = await store.get({
    tenantId: input.tenantId, objectKey: stored.objectKey,
    expectedSha256: stored.artifactSha256,
  });
  if (!back.equals(input.result.artifactBytes)) {
    throw new Stage22PersistenceUnavailable("Stage 22 artifact readback bytes differ from built bytes.");
  }
  const sql = await database();
  const r = input.result;
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    INSERT INTO solvex_enterprise.stage22_products
      (id, tenant_id, solution_job_id, problem_id, product_id, product_type, status,
       availability, release_authorization, source_sha256, artifact_sha256, bundle_sha256,
       object_key, storage_profile, size_bytes, manifest, provenance, sbom,
       independent_verification, functional_tests, security_tests)
    VALUES (${randomUUID()}::uuid, ${input.tenantId}, ${input.jobId}::uuid, ${input.problemId}::uuid,
      ${r.productId}, ${r.productType}, 'PASSED', ${r.availability}, ${r.releaseAuthorization},
      ${input.sourceSha256}, ${r.artifactSha256}, ${String(r.provenance.bundleSha256)},
      ${stored.objectKey}, ${stored.storageProfile}, ${stored.sizeBytes},
      ${JSON.stringify({ productId: r.productId, files: r.files, buildId: r.buildId })}::jsonb,
      ${JSON.stringify(r.provenance)}::jsonb, ${JSON.stringify(r.sbom)}::jsonb,
      ${JSON.stringify(r.independentVerification)}::jsonb,
      ${JSON.stringify(r.functionalTests)}::jsonb, ${JSON.stringify(r.securityTests)}::jsonb)
    ON CONFLICT (tenant_id, product_id) DO NOTHING
    RETURNING product_id, solution_job_id, problem_id, product_type, status, availability,
      release_authorization, source_sha256, artifact_sha256, bundle_sha256, object_key,
      size_bytes, manifest, provenance, sbom, independent_verification,
      functional_tests, security_tests, failure_reason, created_at
  `);
  if (!rows.length) throw new Stage22PersistenceUnavailable("Stage 22 product record already exists for this tenant/product (idempotent conflict).");
  return rows[0] as Stage22ProductRecord;
}

/** Tenant-scoped read. Tenant identity comes only from the verified principal. */
export async function getStage22Product(
  principal: { tenantId: string }, productId: string,
): Promise<Stage22ProductRecord | null> {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(productId)) return null;
  const sql = await database();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    SELECT product_id, solution_job_id, problem_id, product_type, status, availability,
      release_authorization, source_sha256, artifact_sha256, bundle_sha256, object_key,
      size_bytes, manifest, provenance, sbom, independent_verification,
      functional_tests, security_tests, failure_reason, created_at
    FROM solvex_enterprise.stage22_products
    WHERE tenant_id = ${principal.tenantId} AND product_id = ${productId}
    LIMIT 1
  `);
  return (rows[0] as Stage22ProductRecord) ?? null;
}

/** Download/open bytes: tenant-checked record first, then digest-verified store read. */
export async function readStage22ProductBytes(
  principal: { tenantId: string }, productId: string, store?: EnterpriseArtifactStore,
): Promise<{ record: Stage22ProductRecord; bytes: Buffer } | null> {
  const record = await getStage22Product(principal, productId);
  if (!record || record.status !== "PASSED" || !record.object_key || !record.bundle_sha256) return null;
  const artifactStore = store ?? createS3EnterpriseArtifactStore();
  const bytes = await artifactStore.get({
    tenantId: principal.tenantId, objectKey: record.object_key,
    expectedSha256: record.bundle_sha256,
  });
  return { record, bytes };
}

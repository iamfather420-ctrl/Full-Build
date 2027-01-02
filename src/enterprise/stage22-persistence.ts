/**
 * Stage 22 product persistence: tenant-scoped record (migration 0041,
 * idempotency + BLOCKED records in 0043) + private S3 artifact bytes via
 * the existing EnterpriseArtifactStore.
 * Fail-closed: unconfigured DB/storage throws; a PASSED product is never
 * recorded without stored bytes read back with matching SHA-256.
 * Idempotent per (tenant_id, solution_job_id, source_sha256): a retry
 * returns the existing PASSED row, and a BLOCKED row is upgraded in place
 * if a later attempt becomes eligible. No duplicate product rows.
 */
import { randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";
import { createS3EnterpriseArtifactStore, type EnterpriseArtifactStore } from "./artifact-store.js";
import { stage22BlockedProductId } from "./stage22-wiring.js";
import type { Stage22Result } from "./stage22-product.js";

export class Stage22PersistenceUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "Stage22PersistenceUnavailable"; }
}

/** runtime = control plane credential; worker = isolated worker credential. */
export type Stage22DatabaseScope = "runtime" | "worker";

/** Minimal tagged-template SQL surface (Neon serverless compatible). */
export type Stage22Sql = (
  strings: TemplateStringsArray, ...values: unknown[]
) => Promise<Array<Record<string, unknown>>>;

async function database(scope: Stage22DatabaseScope = "runtime"): Promise<Stage22Sql> {
  const envName = scope === "worker"
    ? "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL"
    : "SOLVEX_ENTERPRISE_DATABASE_URL";
  const url = process.env[envName];
  if (!url) throw new Stage22PersistenceUnavailable(`${envName} is not configured.`);
  const { neon } = await import("@neondatabase/serverless");
  return neon(url) as unknown as Stage22Sql;
}

export interface Stage22LeaseFence { owner: string; fencingToken: number }

/** Runtime-without-fence is reserved for privileged verifier/reaper reconciliation; worker writes never bypass fencing. */
function assertStage22WriteFence(scope: Stage22DatabaseScope | undefined, fence: Stage22LeaseFence | undefined): void {
  if (scope === "runtime" && fence === undefined) return;
  if (!fence?.owner || !Number.isSafeInteger(fence.fencingToken) || fence.fencingToken < 1) {
    throw new Stage22PersistenceUnavailable("Worker Stage 22 writes require a valid lease owner and fencing token.");
  }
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

/** Tenant-scoped read. Tenant identity comes only from the verified principal. */
export async function getStage22Product(
  principal: { tenantId: string }, productId: string,
  options: { scope?: Stage22DatabaseScope; sql?: Stage22Sql } = {},
): Promise<Stage22ProductRecord | null> {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(productId)) return null;
  const sql = options.sql ?? await database(options.scope);
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    SELECT product_id, solution_job_id, problem_id, product_type, status, availability,
      release_authorization, source_sha256, artifact_sha256, bundle_sha256, object_key,
      size_bytes, manifest, provenance, sbom, independent_verification,
      functional_tests, security_tests, failure_reason, created_at
    FROM solvex_enterprise.stage22_products
    WHERE tenant_id = ${principal.tenantId} AND product_id = ${productId}
    LIMIT 1
  `) as Array<Record<string, unknown>>;
  return (rows[0] as unknown as Stage22ProductRecord) ?? null;
}

/** Latest tenant-scoped Stage 22 record for one job, or null (fail-closed). */
export async function getStage22ProductForJob(
  principal: { tenantId: string }, jobId: string,
  options: { scope?: Stage22DatabaseScope; sql?: Stage22Sql } = {},
): Promise<Stage22ProductRecord | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) return null;
  const sql = options.sql ?? await database(options.scope);
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    SELECT product_id, solution_job_id, problem_id, product_type, status, availability,
      release_authorization, source_sha256, artifact_sha256, bundle_sha256, object_key,
      size_bytes, manifest, provenance, sbom, independent_verification,
      functional_tests, security_tests, failure_reason, created_at
    FROM solvex_enterprise.stage22_products
    WHERE tenant_id = ${principal.tenantId} AND solution_job_id = ${jobId}::uuid
    ORDER BY created_at DESC
    LIMIT 1
  `) as Array<Record<string, unknown>>;
  return (rows[0] as unknown as Stage22ProductRecord) ?? null;
}

/** Store PASSED product bytes, read them back, then record. Order matters. */
export async function persistStage22Product(input: {
  tenantId: string; jobId: string; problemId: string; sourceSha256: string;
  result: Extract<Stage22Result, { status: "PASSED" }>;
  store?: EnterpriseArtifactStore;
  scope?: Stage22DatabaseScope;
  leaseFence?: Stage22LeaseFence;
  sql?: Stage22Sql;
}): Promise<Stage22ProductRecord> {
  assertStage22WriteFence(input.scope, input.leaseFence);
  // Idempotent retry: an existing PASSED row for this job/source is final.
  const existing = await getStage22ProductForJob(
    { tenantId: input.tenantId }, input.jobId, { scope: input.scope, sql: input.sql },
  ).catch(() => null);
  if (existing && existing.status === "PASSED" && existing.source_sha256 === input.sourceSha256) {
    return existing;
  }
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
  const sql = input.sql ?? await database(input.scope);
  const r = input.result;
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
    ),
    lease_guard AS MATERIALIZED (
      SELECT j.id
        FROM solvex_enterprise.solution_jobs j
        CROSS JOIN tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${input.jobId}::uuid
         AND j.source_sha256 = ${input.sourceSha256}
         AND (${(input.scope === "runtime" && input.leaseFence === undefined)} OR (
           j.lease_owner = ${input.leaseFence?.owner ?? ""}
           AND j.lease_fencing_token = ${input.leaseFence?.fencingToken ?? -1}
           AND j.lease_expires_at > NOW()
           AND j.status IN ('RUNNING','REVIEW_REQUIRED','BLOCKED','FAILED')
         ))
       FOR UPDATE OF j
    )
    INSERT INTO solvex_enterprise.stage22_products
      (id, tenant_id, solution_job_id, problem_id, product_id, product_type, status,
       availability, release_authorization, source_sha256, artifact_sha256, bundle_sha256,
       object_key, storage_profile, size_bytes, manifest, provenance, sbom,
       independent_verification, functional_tests, security_tests, failure_reason)
    SELECT ${randomUUID()}::uuid, ${input.tenantId}, ${input.jobId}::uuid, ${input.problemId}::uuid,
      ${r.productId}, ${r.productType}, 'PASSED', ${r.availability}, ${r.releaseAuthorization},
      ${input.sourceSha256}, ${r.artifactSha256}, ${String(r.provenance.bundleSha256)},
      ${stored.objectKey}, ${stored.storageProfile}, ${stored.sizeBytes},
      ${JSON.stringify({ productId: r.productId, files: r.files, buildId: r.buildId })}::jsonb,
      ${JSON.stringify(r.provenance)}::jsonb, ${JSON.stringify(r.sbom)}::jsonb,
      ${JSON.stringify(r.independentVerification)}::jsonb,
      ${JSON.stringify(r.functionalTests)}::jsonb, ${JSON.stringify(r.securityTests)}::jsonb, NULL
    FROM lease_guard
    ON CONFLICT (tenant_id, solution_job_id, source_sha256) DO UPDATE SET
      product_id = EXCLUDED.product_id, product_type = EXCLUDED.product_type,
      status = 'PASSED', availability = EXCLUDED.availability,
      release_authorization = EXCLUDED.release_authorization,
      artifact_sha256 = EXCLUDED.artifact_sha256, bundle_sha256 = EXCLUDED.bundle_sha256,
      object_key = EXCLUDED.object_key, storage_profile = EXCLUDED.storage_profile,
      size_bytes = EXCLUDED.size_bytes, manifest = EXCLUDED.manifest,
      provenance = EXCLUDED.provenance, sbom = EXCLUDED.sbom,
      independent_verification = EXCLUDED.independent_verification,
      functional_tests = EXCLUDED.functional_tests,
      security_tests = EXCLUDED.security_tests, failure_reason = NULL
      WHERE solvex_enterprise.stage22_products.status <> 'PASSED'
    RETURNING product_id, solution_job_id, problem_id, product_type, status, availability,
      release_authorization, source_sha256, artifact_sha256, bundle_sha256, object_key,
      size_bytes, manifest, provenance, sbom, independent_verification,
      functional_tests, security_tests, failure_reason, created_at
  `) as Array<Record<string, unknown>>;
  if (rows.length) return rows[0] as unknown as Stage22ProductRecord;
  // Concurrent writer recorded PASSED first; return that row, never duplicate.
  const winner = await getStage22ProductForJob(
    { tenantId: input.tenantId }, input.jobId, { scope: input.scope, sql: input.sql },
  );
  if (winner && winner.status === "PASSED") return winner;
  throw new Stage22PersistenceUnavailable("Stage 22 product record could not be confirmed after upsert.");
}

/**
 * Record an honest BLOCKED/FAILED Stage 22 outcome for a job. Never
 * downgrades an existing PASSED row; retries upsert the same row.
 */
export async function recordStage22Blocked(input: {
  tenantId: string; jobId: string; problemId: string; sourceSha256: string;
  status?: "BLOCKED" | "FAILED";
  reason: string;
  blockers?: string[];
  required?: string[];
  scope?: Stage22DatabaseScope;
  leaseFence?: Stage22LeaseFence;
  sql?: Stage22Sql;
}): Promise<Stage22ProductRecord> {
  assertStage22WriteFence(input.scope, input.leaseFence);
  const sql = input.sql ?? await database(input.scope);
  const status = input.status ?? "BLOCKED";
  const productId = stage22BlockedProductId(input.jobId, input.sourceSha256);
  const manifest = {
    productId, stage22Status: status,
    blockers: input.blockers ?? [], required: input.required ?? [],
  };
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
    ),
    lease_guard AS MATERIALIZED (
      SELECT j.id
        FROM solvex_enterprise.solution_jobs j
        CROSS JOIN tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${input.jobId}::uuid
         AND j.source_sha256 = ${input.sourceSha256}
         AND (${(input.scope !== "worker" && input.leaseFence === undefined)} OR (
           j.lease_owner = ${input.leaseFence?.owner ?? ""}
           AND j.lease_fencing_token = ${input.leaseFence?.fencingToken ?? -1}
           AND j.lease_expires_at > NOW()
           AND j.status IN ('RUNNING','REVIEW_REQUIRED','BLOCKED','FAILED')
         ))
       FOR UPDATE OF j
    )
    INSERT INTO solvex_enterprise.stage22_products
      (id, tenant_id, solution_job_id, problem_id, product_id, product_type, status,
       availability, release_authorization, source_sha256, manifest, failure_reason)
    SELECT ${randomUUID()}::uuid, ${input.tenantId}, ${input.jobId}::uuid, ${input.problemId}::uuid,
      ${productId}, 'undetermined', ${status}, 'NOT_AVAILABLE', 'NOT_AUTHORIZED',
      ${input.sourceSha256}, ${JSON.stringify(manifest)}::jsonb, ${input.reason.slice(0, 2000)}
    FROM lease_guard
    ON CONFLICT (tenant_id, solution_job_id, source_sha256) DO UPDATE SET
      status = EXCLUDED.status, manifest = EXCLUDED.manifest,
      failure_reason = EXCLUDED.failure_reason
      WHERE solvex_enterprise.stage22_products.status <> 'PASSED'
    RETURNING product_id, solution_job_id, problem_id, product_type, status, availability,
      release_authorization, source_sha256, artifact_sha256, bundle_sha256, object_key,
      size_bytes, manifest, provenance, sbom, independent_verification,
      functional_tests, security_tests, failure_reason, created_at
  `) as Array<Record<string, unknown>>;
  if (rows.length) return rows[0] as unknown as Stage22ProductRecord;
  const existing = await getStage22ProductForJob(
    { tenantId: input.tenantId }, input.jobId, { scope: input.scope, sql: input.sql },
  );
  if (existing) return existing;
  throw new Stage22PersistenceUnavailable("Stage 22 blocked record could not be confirmed after upsert.");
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

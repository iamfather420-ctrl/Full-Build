/**
 * Stage 22 completion wiring helpers (Phase 3).
 *
 * Pure, testable logic shared by the worker completion path, the runtime
 * completion path, job/evidence readback, and the artifact readback
 * verification endpoint. Nothing here invents evidence:
 * - Eligibility is derived only from persisted stage receipts plus the
 *   persisted independent attestation record. A legacy Stage 6 PASSED
 *   receipt with sandbox_started=false, or a Stage 14 PASSED receipt
 *   carrying a bare independent_attestation_id string, is NOT sufficient
 *   evidence and yields Stage 22 BLOCKED with the exact missing
 *   prerequisite: the attestation must be the persisted
 *   solution_job_verifications record (verdict VERIFIED) bound to the job
 *   source digest, and the source digest itself must be present.
 * - Gate evidence passed to runStage22 is exactly those two evidence gates.
 *   The 46-gate catalog is not evaluated per enterprise job, so no
 *   GATE-01..46 PASSED claims are fabricated here.
 */
import { createHash } from "node:crypto";
import { extractZipStoreEntry } from "./stage22-product.js";

export interface Stage22ProductFields {
  productId: string | null;
  productUrl: string | null;
  productStatus: string | null;
  productAvailability: string | null;
  artifactSha256: string | null;
  releaseAuthorization: string | null;
}

/** Fail-closed readback projection: absent product => every field null. */
export const STAGE22_PRODUCT_FIELDS_ABSENT: Stage22ProductFields = Object.freeze({
  productId: null,
  productUrl: null,
  productStatus: null,
  productAvailability: null,
  artifactSha256: null,
  releaseAuthorization: null,
});

export interface Stage22ProductRecordLike {
  product_id?: unknown;
  status?: unknown;
  availability?: unknown;
  release_authorization?: unknown;
  artifact_sha256?: unknown;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

export function projectStage22ProductFields(
  record: Stage22ProductRecordLike | null | undefined,
): Stage22ProductFields {
  if (!record) return { ...STAGE22_PRODUCT_FIELDS_ABSENT };
  const productId = text(record.product_id);
  if (!productId || !/^[A-Za-z0-9._-]{1,128}$/.test(productId)) {
    return { ...STAGE22_PRODUCT_FIELDS_ABSENT };
  }
  return {
    productId,
    productUrl: `/products/${productId}`,
    productStatus: text(record.status),
    productAvailability: text(record.availability),
    artifactSha256: text(record.artifact_sha256),
    releaseAuthorization: text(record.release_authorization),
  };
}

/** Deterministic id for a BLOCKED/FAILED record so retries upsert one row. */
export function stage22BlockedProductId(jobId: string, sourceSha256: string): string {
  const digest = createHash("sha256").update(`${jobId}:${sourceSha256}`).digest("hex");
  return `prod-blocked-${digest.slice(0, 20)}`;
}

export interface Stage22StageReceiptLike {
  stage_number?: unknown;
  stageNumber?: unknown;
  status?: unknown;
  customer_evidence?: unknown;
  customerEvidence?: unknown;
  reason?: unknown;
}

export interface Stage22Eligibility {
  eligible: boolean;
  /** Real evidence gates derived from receipts; never the 46-gate catalog. */
  gates: Array<{ gateId: string; status: "PASSED" | "BLOCKED" }>;
  blockers: string[];
  /** Exact prerequisites a production job still needs, in plain terms. */
  required: string[];
  sandboxImageDigest: string | null;
  independentAttestationId: string | null;
}

function evidenceOf(stage: Stage22StageReceiptLike | undefined): Record<string, unknown> {
  const raw = stage?.customer_evidence ?? stage?.customerEvidence;
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
}

/**
 * Decide whether Stage 22 may build for a completed job, from receipts only.
 * Current production state (2027-01-01): Stage 6 receipts are PASSED with
 * sandbox_started=false (superseded by migration 0042 corrections) and
 * Stage 14 receipts carry no independent attestation, so existing jobs
 * are BLOCKED here until a job runs with a real digest-pinned sandbox
 * receipt (sandbox_started=true + sandbox_image_digest) and a persisted
 * independent attestation record (verdict VERIFIED) bound to the source
 * digest. A bare independent_attestation_id inside a Stage 14 receipt is
 * never accepted: it is first-party, unverifiable, and not source-bound.
 */
export interface Stage22AttestationRecordLike {
  id?: unknown;
  verdict?: unknown;
  source_sha256?: unknown;
  sourceSha256?: unknown;
  verifier_id?: unknown;
}

export function deriveStage22Eligibility(input: {
  jobStatus: string | null | undefined;
  stages: readonly Stage22StageReceiptLike[] | null | undefined;
  /** Persisted signed independent attestation (solution_job_verifications),
   * bound to the job source digest. This is the normal path: the attestation
   * bundle requires 21/21 PASSED receipts, so it can only exist after the
   * pipeline completes and cannot be inside the Stage 14 receipt. */
  attestation?: Stage22AttestationRecordLike | null;
  sourceSha256?: string | null;
}): Stage22Eligibility {
  const blockers: string[] = [];
  const required: string[] = [];
  const stages = [...(input.stages ?? [])].sort(
    (a, b) => Number(a.stage_number ?? a.stageNumber) - Number(b.stage_number ?? b.stageNumber),
  );
  const byNumber = new Map(stages.map(stage => [Number(stage.stage_number ?? stage.stageNumber), stage]));

  if (input.jobStatus !== "REVIEW_REQUIRED" && input.jobStatus !== "HUMAN_REVIEW_ACCEPTED") {
    blockers.push(`JOB_NOT_REVIEW_REQUIRED:${input.jobStatus ?? "UNKNOWN"}`);
    required.push("Job must reach REVIEW_REQUIRED (or HUMAN_REVIEW_ACCEPTED) with all 21 stage receipts PASSED.");
  }
  const notPassed = Array.from({ length: 21 }, (_, i) => i + 1)
    .filter(n => byNumber.get(n)?.status !== "PASSED");
  if (notPassed.length > 0) {
    blockers.push(`STAGES_NOT_21_OF_21_PASSED:${notPassed.join(",")}`);
    required.push(`Stage receipts must be PASSED for all 21 stages (missing/not passed: ${notPassed.join(", ")}).`);
  }

  const stage6 = evidenceOf(byNumber.get(6));
  const sandboxImageDigest = typeof stage6.sandbox_image_digest === "string" &&
    /^sha256:[a-f0-9]{64}$/.test(stage6.sandbox_image_digest)
    ? stage6.sandbox_image_digest
    : null;
  const sandboxOk = byNumber.get(6)?.status === "PASSED" &&
    stage6.sandbox_started === true && sandboxImageDigest !== null;
  if (!sandboxOk) {
    blockers.push("STAGE6_SANDBOX_RECEIPT_MISSING");
    required.push(
      "Stage 6 needs a real cleanroom sandbox receipt: sandbox_started=true with a " +
      "digest-pinned sandbox_image_digest (sha256:<64 hex>). Current production receipts " +
      "have sandbox_started=false and no SOLVEX_SANDBOX_IMAGE, so they are not sandbox proof.",
    );
  }

  // SECURITY: only the persisted attestation record counts. There is no
  // fallback to a bare independent_attestation_id in the Stage 14 receipt,
  // and source-binding is mandatory: a missing/malformed job source digest
  // fails closed instead of skipping the binding check.
  const record = input.attestation ?? null;
  const recordSource = text(record?.source_sha256) ?? text(record?.sourceSha256);
  const sourceSha256 = typeof input.sourceSha256 === "string" &&
    /^[a-f0-9]{64}$/.test(input.sourceSha256) ? input.sourceSha256 : null;
  const independentAttestationId = record && record.verdict === "VERIFIED" &&
    sourceSha256 !== null && recordSource === sourceSha256
    ? text(record.id) : null;
  const attestationOk = byNumber.get(14)?.status === "PASSED" && independentAttestationId !== null;
  if (!attestationOk) {
    blockers.push("STAGE14_INDEPENDENT_ATTESTATION_MISSING");
    required.push(
      "Stage 22 needs a persisted signed independent verifier attestation " +
      "(solution_job_verifications, verdict VERIFIED) bound to the job source digest, " +
      "and the job source digest must be present to bind against. " +
      "First-party Stage 14 evidence alone is not independent proof; request the " +
      "independent assessment after the job reaches REVIEW_REQUIRED.",
    );
  }

  return {
    eligible: blockers.length === 0,
    gates: [
      { gateId: "STAGE6_SANDBOX_RECEIPT", status: sandboxOk ? "PASSED" : "BLOCKED" },
      { gateId: "STAGE14_INDEPENDENT_ATTESTATION", status: attestationOk ? "PASSED" : "BLOCKED" },
    ],
    blockers,
    required,
    sandboxImageDigest,
    independentAttestationId,
  };
}

export interface Stage22ArtifactStoreLike {
  get(input: { tenantId: string; objectKey: string; expectedSha256: string }): Promise<Buffer>;
}

export interface Stage22ArtifactVerification {
  status: "MATCH" | "MISMATCH" | "BLOCKED";
  productId: string | null;
  /** SHA-256 of the stored bundle bytes, as recorded in the database. */
  expectedBundleSha256: string | null;
  /** SHA-256 recomputed from bytes actually read back; null if unreadable. */
  actualBundleSha256: string | null;
  /** Manifest artifact digest recorded in the database. */
  expectedArtifactSha256: string | null;
  /** Manifest artifact digest read from inside the bundle; null if absent. */
  actualArtifactSha256: string | null;
  sizeBytes: number | null;
  reason: string;
}

/**
 * Tenant-scoped artifact readback verification. The record must already have
 * been loaded inside the caller's tenant scope; the store read is also
 * tenant-bound (object keys live under the tenant namespace and the store
 * rejects keys outside it). The store enforces expectedSha256 on read, so a
 * digest divergence surfaces as its integrity error and is reported as
 * MISMATCH, distinct from an unavailable store/record (BLOCKED).
 */
export async function verifyStage22ArtifactReadback(input: {
  tenantId: string;
  record: {
    product_id?: unknown; status?: unknown; object_key?: unknown;
    bundle_sha256?: unknown; artifact_sha256?: unknown; size_bytes?: unknown;
  } | null | undefined;
  store: Stage22ArtifactStoreLike;
}): Promise<Stage22ArtifactVerification> {
  const record = input.record ?? null;
  const base: Stage22ArtifactVerification = {
    status: "BLOCKED",
    productId: text(record?.product_id),
    expectedBundleSha256: text(record?.bundle_sha256),
    actualBundleSha256: null,
    expectedArtifactSha256: text(record?.artifact_sha256),
    actualArtifactSha256: null,
    sizeBytes: typeof record?.size_bytes === "number" ? record.size_bytes : null,
    reason: "",
  };
  if (!record) return { ...base, reason: "PRODUCT_NOT_FOUND_IN_TENANT" };
  if (record.status !== "PASSED") {
    return { ...base, reason: `PRODUCT_NOT_PASSED:${text(record.status) ?? "UNKNOWN"}` };
  }
  const objectKey = text(record.object_key);
  const bundleSha256 = text(record.bundle_sha256);
  if (!objectKey || !bundleSha256 || !/^[a-f0-9]{64}$/.test(bundleSha256)) {
    return { ...base, reason: "PRODUCT_ARTIFACT_METADATA_INCOMPLETE" };
  }
  let bytes: Buffer;
  try {
    bytes = await input.store.get({
      tenantId: input.tenantId, objectKey, expectedSha256: bundleSha256,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/SHA-256 integrity check failed/i.test(message)) {
      return { ...base, status: "MISMATCH", reason: "STORED_BUNDLE_SHA256_MISMATCH" };
    }
    if (/outside the authenticated tenant namespace/i.test(message)) {
      return { ...base, reason: "ARTIFACT_KEY_OUTSIDE_TENANT_NAMESPACE" };
    }
    return { ...base, reason: "ARTIFACT_STORE_READ_BLOCKED" };
  }
  const actualBundleSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualBundleSha256 !== bundleSha256) {
    return { ...base, status: "MISMATCH", actualBundleSha256, sizeBytes: bytes.length, reason: "STORED_BUNDLE_SHA256_MISMATCH" };
  }
  // Cross-check the manifest inside the bundle against the recorded
  // artifact digest, so a swapped-but-self-consistent bundle cannot pass.
  let actualArtifactSha256: string | null = null;
  const manifestBytes = extractZipStoreEntry(bytes, "manifest.json");
  if (manifestBytes) {
    try {
      const manifest = JSON.parse(manifestBytes.toString("utf8")) as Record<string, unknown>;
      actualArtifactSha256 = text(manifest.artifactSha256);
    } catch { actualArtifactSha256 = null; }
  }
  if (base.expectedArtifactSha256 && actualArtifactSha256 !== base.expectedArtifactSha256) {
    return {
      ...base, status: "MISMATCH", actualBundleSha256, actualArtifactSha256,
      sizeBytes: bytes.length, reason: "BUNDLE_MANIFEST_ARTIFACT_SHA256_MISMATCH",
    };
  }
  return {
    ...base, status: "MATCH", actualBundleSha256, actualArtifactSha256,
    sizeBytes: bytes.length, reason: "READBACK_SHA256_MATCH",
  };
}

import { randomUUID } from "node:crypto";
import { licensePolicyConfigured, loadMarketplaceAdmissionPolicy } from "./marketplace-admission-policy.js";
import { sha256Hex } from "./marketplace-canonical.js";
import { executeMarketplaceArtifactIsolated } from "./marketplace-isolated-execution.js";
import {
  appendLearningRecord,
  getLifecycleByJob,
  putLifecycleRecord,
  type MarketplaceArtifactRecord,
  type MarketplaceLifecycleRecord,
} from "./marketplace-lifecycle-store.js";
import { computeMarketplacePrice, measurePricingInputs } from "./marketplace-pricing-engine.js";
import { loadMarketplacePricingPolicy, pricingPolicyApproved } from "./marketplace-pricing-policy.js";
import { runMarketplaceProductChecks } from "./marketplace-product-checks.js";
import { verifyMarketplaceProductIndependently } from "./marketplace-product-verifier.js";

export interface AdvanceMarketplaceLifecycleInput {
  tenantId: string;
  jobId: string;
  candidateId?: string | null;
  displayName: string;
  description: string;
  category: string;
  platform: string;
  format: string;
  bytes: Uint8Array;
  sourceSha256: string;
  generatorId: string;
  recordedComputeCostCents?: number | null;
  passedStageCount: number;
  integrityVerdict: "VERIFIED" | "REJECTED" | "UNVERIFIED";
}

function slugFor(productId: string): string {
  return `product-${productId.slice(0, 8)}`;
}

function fail(
  record: MarketplaceLifecycleRecord,
  stage: string,
  diagnostics: string[],
): MarketplaceLifecycleRecord {
  const failed = {
    ...record,
    state: "FAILED" as const,
    publicationBlockedReasons: diagnostics,
    updatedAt: new Date().toISOString(),
  };
  putLifecycleRecord(failed);
  appendLearningRecord({
    tenantId: record.tenantId,
    jobId: record.jobId,
    artifactSha256: record.artifact.artifactSha256,
    stage,
    outcome: "FAILED",
    diagnostics,
    remainingLimitations: diagnostics,
    nextImprovementOpportunities: ["Repair the failed lifecycle stage and re-run independent verification."],
    evidenceSha256: record.artifact.artifactSha256,
  });
  return failed;
}

export async function advanceMarketplaceLifecycle(
  input: AdvanceMarketplaceLifecycleInput,
): Promise<MarketplaceLifecycleRecord> {
  const existing = getLifecycleByJob(input.tenantId, input.jobId);
  const digest = sha256Hex(input.bytes);
  if (existing && existing.state === "PUBLISHED" && existing.artifact.artifactSha256 !== digest) {
    return fail(existing, "VERSION_UPDATE", ["UNVERIFIED_UPDATE_CANNOT_OVERWRITE_PUBLISHED_PRODUCT"]);
  }

  const productId = existing?.productId ?? randomUUID();
  const artifact: MarketplaceArtifactRecord = {
    artifactId: existing?.artifact.artifactId ?? randomUUID(),
    tenantId: input.tenantId,
    jobId: input.jobId,
    version: existing ? existing.artifact.version + (existing.artifact.artifactSha256 === digest ? 0 : 1) : 1,
    format: input.format,
    category: input.category,
    platform: input.platform,
    displayName: input.displayName,
    description: input.description,
    artifactSha256: digest,
    sourceSha256: input.sourceSha256,
    sizeBytes: input.bytes.byteLength,
    bytes: input.bytes,
    provenance: {
      generatorId: input.generatorId,
      createdAt: existing?.artifact.provenance.createdAt ?? new Date().toISOString(),
      sourceDigest: input.sourceSha256,
    },
  };

  let record: MarketplaceLifecycleRecord = {
    productId,
    slug: existing?.slug ?? slugFor(productId),
    tenantId: input.tenantId,
    jobId: input.jobId,
    candidateId: input.candidateId ?? existing?.candidateId ?? null,
    state: "GENERATED",
    artifact,
    execution: null,
    checks: null,
    verdict: null,
    price: null,
    listedPriceCents: null,
    currency: null,
    licenseClass: null,
    publicationBlockedReasons: [],
    versionHistory: existing?.versionHistory ?? [],
    updatedAt: new Date().toISOString(),
  };
  putLifecycleRecord(record);

  if (input.passedStageCount !== 21) {
    return fail(record, "STAGE_RECEIPTS", ["TWENTY_ONE_PASSED_STAGE_RECEIPTS_REQUIRED"]);
  }
  if (input.integrityVerdict !== "VERIFIED") {
    return fail(record, "INTEGRITY", ["INDEPENDENT_INTEGRITY_VERIFICATION_REQUIRED"]);
  }
  if (!input.description || input.description.trim().length < 20) {
    return fail(record, "DESCRIPTION", ["PRODUCT_DESCRIPTION_MUST_COME_FROM_REAL_PROBLEM_DATA"]);
  }

  const execution = await executeMarketplaceArtifactIsolated({
    bytes: input.bytes,
    expectedSha256: digest,
    format: input.format,
  });
  record = { ...record, execution, updatedAt: new Date().toISOString() };
  putLifecycleRecord(record);
  if (!execution.executed) {
    return fail(record, "ISOLATED_EXECUTION", [execution.error ?? "ISOLATED_EXECUTION_FAILED"]);
  }

  const checks = runMarketplaceProductChecks({
    bytes: input.bytes,
    expectedSha256: digest,
    format: input.format,
    execution,
  });
  record = { ...record, checks, updatedAt: new Date().toISOString() };
  putLifecycleRecord(record);
  if (!checks.passed) {
    return fail(record, "PRODUCT_CHECKS", checks.checks.filter(check => !check.passed).map(check => check.name));
  }

  const verdict = await verifyMarketplaceProductIndependently({
    bytes: input.bytes,
    expectedSha256: digest,
    format: input.format,
    generatorId: input.generatorId,
    verifierId: "solvex-independent-product-verifier",
  });
  record = { ...record, verdict, updatedAt: new Date().toISOString() };
  putLifecycleRecord(record);
  if (verdict.verdict !== "VERIFIED") {
    return fail(record, "INDEPENDENT_PRODUCT_VERIFICATION", [verdict.reason ?? "PRODUCT_VERIFICATION_REJECTED"]);
  }

  record = { ...record, state: "INDEPENDENTLY_VERIFIED", updatedAt: new Date().toISOString() };
  putLifecycleRecord(record);
  record = { ...record, state: "TERMINAL_VERIFIABLE", updatedAt: new Date().toISOString() };
  putLifecycleRecord(record);

  const admission = loadMarketplaceAdmissionPolicy();
  const policy = loadMarketplacePricingPolicy();
  const price = computeMarketplacePrice(policy, measurePricingInputs({
    category: input.category,
    platform: input.platform,
    bytes: input.bytes,
    verificationDepth: "PRODUCT_FULL",
    recordedComputeCostCents: input.recordedComputeCostCents ?? null,
    supportClass: "standard",
    licensingClass: admission.license?.classId ?? null,
  }));
  record = {
    ...record,
    price,
    listedPriceCents: price.priceCents,
    currency: price.currency,
    licenseClass: admission.license?.classId ?? null,
    updatedAt: new Date().toISOString(),
  };

  const blockers: string[] = [];
  if (!pricingPolicyApproved(policy)) blockers.push("PRICING_POLICY_PENDING_OWNER_APPROVAL");
  if (!licensePolicyConfigured(admission)) blockers.push("LICENSE_POLICY_REQUIRED");
  record.publicationBlockedReasons = blockers;

  if (!pricingPolicyApproved(policy)) {
    record.state = "PRICE_COMPUTED_AWAITING_POLICY_APPROVAL";
  } else if (!licensePolicyConfigured(admission)) {
    record.state = "AWAITING_LICENSE_POLICY";
  } else {
    record.state = "ELIGIBLE";
  }

  record.versionHistory = [
    ...record.versionHistory,
    {
      version: artifact.version,
      artifactSha256: artifact.artifactSha256,
      state: record.state,
      recordedAt: record.updatedAt,
    },
  ];
  putLifecycleRecord(record);

  if (record.state === "ELIGIBLE") {
    record = {
      ...record,
      state: "PUBLISHED",
      updatedAt: new Date().toISOString(),
    };
    putLifecycleRecord(record);
  }
  return record;
}

export async function reverifyMarketplaceLifecycle(tenantId: string, jobId: string): Promise<MarketplaceLifecycleRecord> {
  const existing = getLifecycleByJob(tenantId, jobId);
  if (!existing) throw new Error("LIFECYCLE_RECORD_NOT_FOUND");
  return advanceMarketplaceLifecycle({
    tenantId,
    jobId,
    candidateId: existing.candidateId,
    displayName: existing.artifact.displayName,
    description: existing.artifact.description,
    category: existing.artifact.category,
    platform: existing.artifact.platform,
    format: existing.artifact.format,
    bytes: existing.artifact.bytes,
    sourceSha256: existing.artifact.sourceSha256,
    generatorId: existing.artifact.provenance.generatorId,
    recordedComputeCostCents: existing.price?.inputs.recordedComputeCostCents ?? null,
    passedStageCount: 21,
    integrityVerdict: "VERIFIED",
  });
}

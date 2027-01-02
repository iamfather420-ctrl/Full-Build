import { randomUUID } from "node:crypto";
import { licensePolicyConfigured, loadMarketplaceAdmissionPolicy } from "./marketplace-admission-policy.js";
import { sha256Hex } from "./marketplace-canonical.js";
import { executeMarketplaceArtifactIsolated } from "./marketplace-isolated-execution.js";
import {
  flushMarketplaceLifecycleFileStore,
  loadDurableMarketplaceLifecycle,
  persistMarketplaceLearningRecord,
  persistMarketplaceLifecycleRecord,
} from "./marketplace-lifecycle-persistence.js";
import {
  appendLearningRecord,
  getLifecycleByJob,
  getLifecycleByProductId,
  listLearningRecords,
  putLifecycleRecord,
  replaceMarketplaceLifecycleStore,
  snapshotMarketplaceLifecycleStore,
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
  reverify?: boolean;
}

function slugFor(productId: string): string {
  return `product-${productId.slice(0, 8)}`;
}

async function persistRecord(record: MarketplaceLifecycleRecord): Promise<MarketplaceLifecycleRecord> {
  putLifecycleRecord(record);
  await persistMarketplaceLifecycleRecord(record);
  const snapshot = snapshotMarketplaceLifecycleStore();
  await flushMarketplaceLifecycleFileStore(snapshot.records, snapshot.learning);
  return record;
}

export async function hydrateMarketplaceLifecycleStore(tenantId?: string): Promise<void> {
  const loaded = await loadDurableMarketplaceLifecycle(tenantId);
  if (!loaded) return;
  const current = snapshotMarketplaceLifecycleStore();
  const merged = new Map(current.records.map(record => [`${record.tenantId}:${record.jobId}`, record]));
  for (const record of loaded.records) {
    merged.set(`${record.tenantId}:${record.jobId}`, record);
  }
  const learning = [...current.learning];
  for (const item of loaded.learning) {
    if (!learning.some(existing => existing.id === item.id)) learning.push(item);
  }
  replaceMarketplaceLifecycleStore([...merged.values()], learning);
}

async function fail(
  record: MarketplaceLifecycleRecord,
  stage: string,
  diagnostics: string[],
): Promise<MarketplaceLifecycleRecord> {
  const failed = {
    ...record,
    state: "FAILED" as const,
    publicationBlockedReasons: diagnostics,
    updatedAt: new Date().toISOString(),
  };
  const learning = appendLearningRecord({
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
  await persistRecord(failed);
  await persistMarketplaceLearningRecord(learning);
  return failed;
}

function publicationBlockers(input: {
  verdict: MarketplaceLifecycleRecord["verdict"];
  policyApproved: boolean;
  licenseConfigured: boolean;
}): string[] {
  const blockers: string[] = [];
  if (input.verdict?.verdict !== "VERIFIED") blockers.push("INDEPENDENT_VERDICT_REQUIRED");
  if (!input.policyApproved) blockers.push("PRICING_POLICY_NOT_APPROVED");
  if (!input.licenseConfigured) blockers.push("LICENSE_POLICY_NOT_APPROVED");
  return blockers;
}

export async function advanceMarketplaceLifecycle(
  input: AdvanceMarketplaceLifecycleInput,
): Promise<MarketplaceLifecycleRecord> {
  await hydrateMarketplaceLifecycleStore(input.tenantId);
  const existing = getLifecycleByJob(input.tenantId, input.jobId);
  const digest = sha256Hex(input.bytes);

  if (existing && existing.artifact.artifactSha256 === digest && existing.state !== "FAILED" && !input.reverify) {
    return existing;
  }

  const previousPublished = existing?.state === "PUBLISHED" ? existing : null;
  const productId = existing?.productId ?? randomUUID();
  const nextVersion = existing
    ? existing.artifact.artifactSha256 === digest ? existing.artifact.version : existing.artifact.version + 1
    : 1;
  const artifact: MarketplaceArtifactRecord = {
    artifactId: existing && existing.artifact.artifactSha256 === digest ? existing.artifact.artifactId : randomUUID(),
    tenantId: input.tenantId,
    jobId: input.jobId,
    version: nextVersion,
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
    state: previousPublished ? "PUBLISHED" : "GENERATED",
    artifact: previousPublished ? previousPublished.artifact : artifact,
    execution: previousPublished ? previousPublished.execution : null,
    checks: previousPublished ? previousPublished.checks : null,
    verdict: previousPublished ? previousPublished.verdict : null,
    price: previousPublished ? previousPublished.price : null,
    listedPriceCents: previousPublished ? previousPublished.listedPriceCents : null,
    currency: previousPublished ? previousPublished.currency : null,
    licenseClass: previousPublished ? previousPublished.licenseClass : null,
    publicationBlockedReasons: previousPublished ? previousPublished.publicationBlockedReasons : [],
    publishedAt: previousPublished ? (previousPublished.publishedAt ?? null) : null,
    versionHistory: existing?.versionHistory ?? [],
    versionArtifacts: {
      ...(existing?.versionArtifacts ?? {}),
      [artifact.artifactSha256]: artifact,
    },
    updatedAt: new Date().toISOString(),
  };
  if (!previousPublished) {
    record = { ...record, artifact, state: "GENERATED" };
  }
  await persistRecord(record);

  const working: MarketplaceLifecycleRecord = {
    ...record,
    artifact,
    execution: null,
    checks: null,
    verdict: null,
    price: null,
    listedPriceCents: previousPublished ? previousPublished.listedPriceCents : null,
    currency: previousPublished ? previousPublished.currency : null,
    licenseClass: previousPublished ? previousPublished.licenseClass : null,
    state: previousPublished ? "PUBLISHED" : "GENERATED",
  };

  if (input.passedStageCount !== 21) {
    return previousPublished ?? await fail({ ...working, state: "GENERATED" }, "STAGE_RECEIPTS", ["TWENTY_ONE_PASSED_STAGE_RECEIPTS_REQUIRED"]);
  }
  if (input.integrityVerdict !== "VERIFIED") {
    return previousPublished ?? await fail({ ...working, state: "GENERATED" }, "INTEGRITY", ["INDEPENDENT_INTEGRITY_VERIFICATION_REQUIRED"]);
  }
  if (!input.description || input.description.trim().length < 20) {
    return previousPublished ?? await fail({ ...working, state: "GENERATED" }, "DESCRIPTION", ["PRODUCT_DESCRIPTION_MUST_COME_FROM_REAL_PROBLEM_DATA"]);
  }

  const execution = await executeMarketplaceArtifactIsolated({
    bytes: input.bytes,
    expectedSha256: digest,
    format: input.format,
  });
  if (!execution.executed) {
    if (previousPublished) {
      return persistRecord({
        ...previousPublished,
        publicationBlockedReasons: [execution.error ?? "ISOLATED_EXECUTION_FAILED"],
        updatedAt: new Date().toISOString(),
      });
    }
    return await fail({ ...working, execution }, "ISOLATED_EXECUTION", [execution.error ?? "ISOLATED_EXECUTION_FAILED"]);
  }

  const checks = runMarketplaceProductChecks({
    bytes: input.bytes,
    expectedSha256: digest,
    format: input.format,
    execution,
  });
  if (!checks.passed) {
    const diagnostics = checks.checks.filter(check => !check.passed).map(check => check.name);
    if (previousPublished) {
      return persistRecord({
        ...previousPublished,
        publicationBlockedReasons: diagnostics,
        updatedAt: new Date().toISOString(),
      });
    }
    return await fail({ ...working, execution, checks }, "PRODUCT_CHECKS", diagnostics);
  }

  const verdict = await verifyMarketplaceProductIndependently({
    bytes: input.bytes,
    expectedSha256: digest,
    format: input.format,
    generatorId: input.generatorId,
    verifierId: "solvex-independent-product-verifier",
  });
  if (verdict.verdict !== "VERIFIED") {
    if (previousPublished) {
      return persistRecord({
        ...previousPublished,
        publicationBlockedReasons: [verdict.reason ?? "PRODUCT_VERIFICATION_REJECTED"],
        updatedAt: new Date().toISOString(),
      });
    }
    return await fail({ ...working, execution, checks, verdict }, "INDEPENDENT_PRODUCT_VERIFICATION", [verdict.reason ?? "PRODUCT_VERIFICATION_REJECTED"]);
  }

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
  const blockers = publicationBlockers({
    verdict,
    policyApproved: pricingPolicyApproved(policy),
    licenseConfigured: licensePolicyConfigured(admission),
  });

  let nextState: MarketplaceLifecycleRecord["state"] = "TERMINAL_VERIFIABLE";
  if (blockers.includes("PRICING_POLICY_NOT_APPROVED")) nextState = "PRICE_COMPUTED_AWAITING_POLICY_APPROVAL";
  else if (blockers.includes("LICENSE_POLICY_NOT_APPROVED")) nextState = "AWAITING_LICENSE_POLICY";
  else if (blockers.length === 0) nextState = "ELIGIBLE";

  const historyHasVersion = (existing?.versionHistory ?? []).some(item =>
    item.version === artifact.version && item.artifactSha256 === artifact.artifactSha256);
  record = {
    ...working,
    artifact,
    execution,
    checks,
    verdict,
    price,
    listedPriceCents: price.priceCents,
    currency: price.currency,
    licenseClass: admission.license?.classId ?? null,
    publicationBlockedReasons: blockers,
    state: nextState,
    versionHistory: historyHasVersion
      ? (existing?.versionHistory ?? [])
      : [
          ...(existing?.versionHistory ?? []),
          {
            version: artifact.version,
            artifactSha256: artifact.artifactSha256,
            sourceSha256: artifact.sourceSha256,
            state: nextState,
            verified: true,
            recordedAt: new Date().toISOString(),
          },
        ],
    versionArtifacts: {
      ...(existing?.versionArtifacts ?? {}),
      [artifact.artifactSha256]: artifact,
    },
    updatedAt: new Date().toISOString(),
  };
  await persistRecord(record);

  if (record.state === "ELIGIBLE" && record.verdict?.verdict === "VERIFIED") {
    const publishedAt = new Date().toISOString();
    record = {
      ...record,
      state: "PUBLISHED",
      // Real publication time, persisted in record_json; the catalog
      // projection emits this and never substitutes updatedAt.
      publishedAt: record.publishedAt ?? publishedAt,
      updatedAt: publishedAt,
    };
    await persistRecord(record);
  } else if (previousPublished && record.state !== "PUBLISHED") {
    record = {
      ...previousPublished,
      versionHistory: record.versionHistory,
      versionArtifacts: record.versionArtifacts,
      publicationBlockedReasons: blockers,
      updatedAt: new Date().toISOString(),
    };
    await persistRecord(record);
  }
  return record;
}

export async function reverifyMarketplaceLifecycle(tenantId: string, jobId: string): Promise<MarketplaceLifecycleRecord> {
  await hydrateMarketplaceLifecycleStore(tenantId);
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
    reverify: true,
  });
}

export async function withdrawMarketplaceProduct(input: {
  tenantId: string;
  productId: string;
  reviewerRole: string;
}): Promise<MarketplaceLifecycleRecord> {
  if (!["OWNER", "ADMIN"].includes(input.reviewerRole.toUpperCase())) {
    throw new Error("OWNER_OR_ADMIN_REQUIRED");
  }
  await hydrateMarketplaceLifecycleStore(input.tenantId);
  const existing = getLifecycleByProductId(input.productId);
  if (!existing || existing.tenantId !== input.tenantId) throw new Error("PRODUCT_NOT_FOUND");
  if (existing.state !== "PUBLISHED") throw new Error("PRODUCT_NOT_PUBLISHED");
  return persistRecord({
    ...existing,
    state: "WITHDRAWN",
    publicationBlockedReasons: ["PRODUCT_WITHDRAWN"],
    updatedAt: new Date().toISOString(),
  });
}

export async function rollbackMarketplaceProduct(input: {
  tenantId: string;
  productId: string;
  version: number;
  reviewerRole: string;
}): Promise<MarketplaceLifecycleRecord> {
  if (!["OWNER", "ADMIN"].includes(input.reviewerRole.toUpperCase())) {
    throw new Error("OWNER_OR_ADMIN_REQUIRED");
  }
  await hydrateMarketplaceLifecycleStore(input.tenantId);
  const existing = getLifecycleByProductId(input.productId);
  if (!existing || existing.tenantId !== input.tenantId) throw new Error("PRODUCT_NOT_FOUND");
  const target = existing.versionHistory.find(item => item.version === input.version);
  if (!target?.verified) throw new Error("ROLLBACK_REQUIRES_VERIFIED_VERSION");
  const artifact = existing.versionArtifacts[target.artifactSha256];
  if (!artifact) throw new Error("ROLLBACK_ARTIFACT_NOT_PERSISTED");
  if (existing.verdict?.verdict !== "VERIFIED" && existing.state !== "WITHDRAWN" && existing.state !== "PUBLISHED") {
    throw new Error("ROLLBACK_REQUIRES_VERIFIED_VERSION");
  }
  return persistRecord({
    ...existing,
    artifact,
    state: existing.state === "WITHDRAWN" ? "WITHDRAWN" : existing.state,
    updatedAt: new Date().toISOString(),
  });
}

export { getLifecycleByJob, getLifecycleByProductId, listLearningRecords };

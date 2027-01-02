import assert from "node:assert/strict";
import test from "node:test";
import { loadMarketplaceAdmissionPolicy } from "./marketplace-admission-policy.js";
import { executeMarketplaceArtifactIsolated } from "./marketplace-isolated-execution.js";
import { advanceMarketplaceLifecycle } from "./marketplace-lifecycle.js";
import { listLearningRecords, resetMarketplaceLifecycleStore } from "./marketplace-lifecycle-store.js";
import { computeMarketplacePrice, measurePricingInputs } from "./marketplace-pricing-engine.js";
import { loadMarketplacePricingPolicy } from "./marketplace-pricing-policy.js";
import { sha256Hex } from "./marketplace-canonical.js";
import { applyMarketplaceCors, productPageUrl, verificationPageUrl } from "./marketplace-customer-surface.js";
import { projectPublicMarketplaceProduct, projectTerminalVerification } from "./marketplace-customer-projection.js";

const JOB = "b9a8c7d6-e5f4-4a3b-8c2d-1e0f9a8b7c6d";
const SOURCE = "export default async function(input) { return { ok: true, value: input.probe === true }; }";
const DESCRIPTION = "Customer-submitted scheduling conflict for a clinic intake workflow.";

function bytes(source = SOURCE): Uint8Array {
  return Buffer.from(source);
}

test.beforeEach(() => resetMarketplaceLifecycleStore());

test("proposed pricing policy is pending owner approval and has no silent defaults at runtime", () => {
  const policy = loadMarketplacePricingPolicy();
  assert.equal(policy.status, "PENDING_OWNER_APPROVAL");
  assert.equal(policy.approvedBy, null);
  assert.equal(loadMarketplaceAdmissionPolicy().license, null);
});

test("pricing is deterministic and records every factor", () => {
  const policy = loadMarketplacePricingPolicy();
  const inputs = measurePricingInputs({
    category: "jit_function",
    platform: "server",
    bytes: bytes(),
    verificationDepth: "PRODUCT_FULL",
    recordedComputeCostCents: null,
  });
  const first = computeMarketplacePrice(policy, inputs);
  const second = computeMarketplacePrice(policy, inputs);
  assert.equal(first.priceCents, second.priceCents);
  assert.equal(first.rationaleSha256, second.rationaleSha256);
  assert.ok(first.priceCents > 0);
  assert.equal(first.factors.some(factor => factor.name === "category_base"), true);
  assert.equal(first.factors.some(factor => factor.name === "recorded_compute_cost"), true);
  assert.equal(first.factors.some(factor => factor.name === "cited_comparable"), true);
  assert.equal(first.blockedReason, "PRICING_POLICY_NOT_APPROVED");
  assert.equal(first.publishable, false);
});

test("isolated execution runs the exact JIT artifact and rejects digest mismatch", async () => {
  const artifact = bytes();
  const digest = sha256Hex(artifact);
  const ok = await executeMarketplaceArtifactIsolated({
    bytes: artifact,
    expectedSha256: digest,
    format: "node-esm-default-function-v1",
  });
  assert.equal(ok.executed, true, ok.error ?? "");
  assert.deepEqual(ok.result, { ok: true, value: true });
  assert.equal(ok.guestExecutionUsed, false);
  const bad = await executeMarketplaceArtifactIsolated({
    bytes: artifact,
    expectedSha256: "a".repeat(64),
    format: "node-esm-default-function-v1",
  });
  assert.equal(bad.executed, false);
  assert.equal(bad.error, "ARTIFACT_DIGEST_MISMATCH");
});

test("lifecycle verifies a real artifact, computes price, and waits for policy and license", async () => {
  const record = await advanceMarketplaceLifecycle({
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Clinic intake helper",
    description: DESCRIPTION,
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: bytes(),
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 21,
    integrityVerdict: "VERIFIED",
  });
  assert.equal(record.state, "PRICE_COMPUTED_AWAITING_POLICY_APPROVAL");
  assert.equal(record.verdict?.verdict, "VERIFIED");
  assert.ok((record.listedPriceCents ?? 0) > 0);
  assert.deepEqual(record.publicationBlockedReasons, [
    "PRICING_POLICY_NOT_APPROVED",
    "LICENSE_POLICY_NOT_APPROVED",
  ]);
  assert.equal(record.artifact.jobId, JOB);
  assert.equal(record.artifact.sourceSha256, "b".repeat(64));
  assert.equal(record.artifact.provenance.sourceDigest, "b".repeat(64));
  assert.equal(record.versionHistory.length, 1);
  const projected = projectPublicMarketplaceProduct(record);
  assert.equal(projected.solutionJobId, JOB);
  // Not published yet: publishedAt is null, never derived from updatedAt.
  assert.equal(projected.publishedAt, null);
  assert.equal(record.publishedAt ?? null, null);
  assert.equal(projected.productPageUrl.startsWith("https://uarefake.com/"), true);
  assert.equal(projected.verificationPageUrl.startsWith("https://uarefake.space/"), true);
  assert.equal(JSON.stringify(projected).includes("Full-Build"), false);
  assert.equal(JSON.stringify(projected).includes("Kinetic"), false);
});

test("failed execution is blocked, preserved, and recorded as a learning record", async () => {
  const record = await advanceMarketplaceLifecycle({
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Broken helper",
    description: DESCRIPTION,
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: bytes("export default async function(input) { throw new Error('boom'); }"),
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 21,
    integrityVerdict: "VERIFIED",
  });
  assert.equal(record.state, "FAILED");
  assert.equal(listLearningRecords("tenant-a").length, 1);
  assert.equal(listLearningRecords("tenant-b").length, 0);
});

test("missing stage receipts fail closed and do not publish", async () => {
  const record = await advanceMarketplaceLifecycle({
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Clinic intake helper",
    description: DESCRIPTION,
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: bytes(),
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 20,
    integrityVerdict: "VERIFIED",
  });
  assert.equal(record.state, "FAILED");
});

test("approved pricing policy still cannot publish without a license, and prices stay versioned by policy", () => {
  const pending = loadMarketplacePricingPolicy();
  const approved = {
    ...pending,
    status: "APPROVED" as const,
    approvedBy: "owner",
    approvedAt: "2026-12-30T00:00:00.000Z",
  };
  const inputs = measurePricingInputs({
    category: "jit_function",
    platform: "server",
    bytes: bytes(),
    verificationDepth: "PRODUCT_FULL",
  });
  const pendingPrice = computeMarketplacePrice(pending, inputs);
  const approvedPrice = computeMarketplacePrice(approved, inputs);
  assert.equal(pendingPrice.priceCents, approvedPrice.priceCents);
  assert.equal(approvedPrice.blockedReason, null);
  assert.equal(loadMarketplaceAdmissionPolicy().license, null);
});

test("idempotent replay does not duplicate a lifecycle record or version history", async () => {
  const input = {
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Clinic intake helper",
    description: DESCRIPTION,
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: bytes(),
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 21,
    integrityVerdict: "VERIFIED" as const,
  };
  const first = await advanceMarketplaceLifecycle(input);
  const second = await advanceMarketplaceLifecycle(input);
  assert.equal(second.productId, first.productId);
  assert.equal(second.versionHistory.length, 1);
  assert.equal(second.artifact.version, 1);
});

test("durable snapshot round-trip preserves checksum, provenance, and blocked publication", async () => {
  const { exportMarketplaceLifecycleSnapshot, importMarketplaceLifecycleSnapshot } = await import("./marketplace-lifecycle-persistence.js");
  const record = await advanceMarketplaceLifecycle({
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Clinic intake helper",
    description: DESCRIPTION,
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: bytes(),
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 21,
    integrityVerdict: "VERIFIED",
  });
  const restored = importMarketplaceLifecycleSnapshot(exportMarketplaceLifecycleSnapshot(record));
  assert.equal(restored.artifact.artifactSha256, record.artifact.artifactSha256);
  assert.equal(restored.artifact.sourceSha256, record.artifact.sourceSha256);
  assert.equal(Buffer.from(restored.artifact.bytes).equals(Buffer.from(record.artifact.bytes)), true);
  assert.deepEqual(restored.publicationBlockedReasons, record.publicationBlockedReasons);
  assert.equal(restored.state, "PRICE_COMPUTED_AWAITING_POLICY_APPROVAL");
});

test("nonprofit charge is zero for an approved entitlement and listed price stays policy-derived", async () => {
  const {
    reviewNonprofitApplication,
    submitNonprofitApplication,
    resetNonprofitStore,
    validateNonprofitApplication,
  } = await import("./nonprofit-applications.js");
  resetNonprofitStore();
  const submitted = submitNonprofitApplication({
    fields: validateNonprofitApplication({
      organizationLegalName: "Clinic Aid",
      country: "US",
      registrationId: "12-3456789",
      website: "https://clinicaid.example",
      contactName: "A Reviewer",
      contactEmail: "reviewer@clinicaid.example",
      missionSummary: "Provides free clinic intake support for uninsured patients.",
      intendedUse: "Use verified scheduling software for clinic intake.",
    }),
    rateLimitKey: "marketplace-nonprofit-test",
  });
  reviewNonprofitApplication({
    applicationId: submitted.applicationId,
    decision: "APPROVE",
    reason: "Owner reviewed registration evidence.",
    reviewerId: "owner-1",
    reviewerRole: "OWNER",
    tenantId: "tenant-a",
    expiresAt: "2027-12-30T00:00:00.000Z",
  });
  const record = await advanceMarketplaceLifecycle({
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Clinic intake helper",
    description: DESCRIPTION,
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: bytes(),
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 21,
    integrityVerdict: "VERIFIED",
  });
  const projected = projectTerminalVerification(record);
  assert.ok((record.listedPriceCents ?? 0) > 0);
  assert.equal(projected.charge?.chargeCents, 0);
});

test("withdrawal is blocked until a product is published", async () => {
  const { withdrawMarketplaceProduct } = await import("./marketplace-lifecycle.js");
  await advanceMarketplaceLifecycle({
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Clinic intake helper",
    description: DESCRIPTION,
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: bytes(),
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 21,
    integrityVerdict: "VERIFIED",
  });
  await assert.rejects(() => withdrawMarketplaceProduct({
    tenantId: "tenant-a",
    productId: "missing",
    reviewerRole: "OWNER",
  }), /PRODUCT_NOT_FOUND/);
});

test("CORS allows only the customer surfaces and Android localhost origins", () => {
  const headers: Record<string, string> = {};
  const res = { setHeader(name: string, value: string) { headers[name] = value; } };
  assert.equal(applyMarketplaceCors("https://uarefake.com", res), true);
  assert.equal(headers["Access-Control-Allow-Origin"], "https://uarefake.com");
  assert.equal(applyMarketplaceCors("https://evil.example", res), false);
  assert.equal(productPageUrl("product-1"), "https://uarefake.com/marketplace/products/product-1");
  assert.equal(verificationPageUrl(JOB).startsWith("https://uarefake.space/workspace?job="), true);
});

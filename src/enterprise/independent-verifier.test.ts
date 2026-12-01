import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { enterpriseEvidenceBundleSha256, verifyEnterpriseEvidenceIntegrity } from "./independent-verifier";

const source = Buffer.from("independent verifier source fixture");
const sourceSha256 = createHash("sha256").update(source).digest("hex");
const workerProfile = `ghcr.io/solvex/worker@sha256:${"a".repeat(64)}`;
const verifierProfile = `ghcr.io/solvex/verifier@sha256:${"b".repeat(64)}`;
const receipts = Array.from({ length: 21 }, (_, index) => ({
  stageNumber: index + 1,
  status: "PASSED",
  durationMs: 12,
  sourceSha256,
  customerEvidence: { operation: `bounded-check-${index + 1}`, observed: true },
}));
const bundleSha = enterpriseEvidenceBundleSha256(receipts);

function input(overrides: Record<string, unknown> = {}) {
  return {
    source,
    expectedSourceSha256: sourceSha256,
    expectedEvidenceBundleSha256: bundleSha,
    workerId: "worker-01",
    verifierId: "verifier-01",
    workerProfile,
    verifierProfile,
    receipts,
    ...overrides,
  } as Parameters<typeof verifyEnterpriseEvidenceIntegrity>[0];
}

test("recomputes both source and evidence hashes and returns review-required, never verified", () => {
  const result = verifyEnterpriseEvidenceIntegrity(input());
  assert.equal(result.state, "INTEGRITY_VALID_REVIEW_REQUIRED");
  assert.equal(result.sourceSha256, sourceSha256);
  assert.equal(result.evidenceBundleSha256, bundleSha);
  assert.equal(result.verifiedStages, 21);
  assert.equal("verdict" in result, false);
});

test("rejects altered source bytes", () => {
  const result = verifyEnterpriseEvidenceIntegrity(input({ source: Buffer.from("tampered") }));
  assert.equal(result.state, "BLOCKED");
  assert.match(result.reason ?? "", /source digest/);
});

test("rejects altered evidence and digest mismatch", () => {
  const changed = receipts.map(item => ({ ...item }));
  changed[4] = { ...changed[4], customerEvidence: { observed: false } };
  const result = verifyEnterpriseEvidenceIntegrity(input({ receipts: changed }));
  assert.equal(result.state, "BLOCKED");
  assert.match(result.reason ?? "", /evidence bundle digest/i);
});

test("rejects missing, duplicated, reordered, or non-passing stages", () => {
  assert.equal(verifyEnterpriseEvidenceIntegrity(input({ receipts: receipts.slice(0, 20) })).state, "BLOCKED");
  const duplicate = receipts.map(item => ({ ...item }));
  duplicate[8] = { ...duplicate[8], stageNumber: 8 };
  assert.equal(verifyEnterpriseEvidenceIntegrity(input({ receipts: duplicate })).state, "BLOCKED");
  const failed = receipts.map(item => ({ ...item }));
  failed[10] = { ...failed[10], status: "BLOCKED" };
  assert.equal(verifyEnterpriseEvidenceIntegrity(input({ receipts: failed })).state, "BLOCKED");
});

test("rejects worker self-verification and shared runtime image", () => {
  assert.match(verifyEnterpriseEvidenceIntegrity(input({ verifierId: "worker-01" })).reason ?? "", /distinct/);
  assert.match(verifyEnterpriseEvidenceIntegrity(input({ verifierProfile: workerProfile })).reason ?? "", /distinct immutable/);
});

test("rejects mutable image tags and unknown receipt fields", () => {
  assert.equal(verifyEnterpriseEvidenceIntegrity(input({ verifierProfile: "latest" })).state, "BLOCKED");
  const injected = receipts.map(item => ({ ...item }));
  injected[0] = { ...injected[0], secret: "must-not-be-ignored" };
  assert.equal(verifyEnterpriseEvidenceIntegrity(input({
    receipts: injected,
    expectedEvidenceBundleSha256: enterpriseEvidenceBundleSha256(injected),
  })).state, "BLOCKED");
});

test("canonical receipt digest is stable across object key ordering", () => {
  const reordered = receipts.map(item => ({
    customerEvidence: item.customerEvidence,
    sourceSha256: item.sourceSha256,
    durationMs: item.durationMs,
    status: item.status,
    stageNumber: item.stageNumber,
  }));
  assert.equal(enterpriseEvidenceBundleSha256(reordered), bundleSha);
});

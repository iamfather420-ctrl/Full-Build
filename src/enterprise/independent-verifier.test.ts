import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  assessEnterpriseVerificationInput,
  canonicalEnterpriseVerifierJson,
  enterpriseEvidenceBundleSha256,
  verifyEnterpriseEvidenceIntegrity,
} from "./independent-verifier";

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


const sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");

function fixture() {
  const artifact = Buffer.from(JSON.stringify({ title: "Candidate", financialAssessment: {
    customerProvided: { stuckAnnualContractUsd: 150000, estimatedInternalDevelopmentCostUsd: 50000, estimatedBottleneckWeeks: 6 },
    proposedCommercialModel: { upfrontUsd: 15000, monthlyUsd: 2500, firstYearTotalUsd: 45000 },
    arithmetic: { firstYearTotalUsd: 45000, firstYearPriceVsInternalBuildEstimateDifferenceUsd: 5000, firstYearPriceAsPercentOfAtRiskArr: 30 }
  } }));
  const sourceSha = sha(artifact);
  const bundle = {
    tenant_id: "tenant-a",
    job_id: "123e4567-e89b-42d3-a456-426614174000",
    worker_id: "worker-a",
    source_sha256: sourceSha,
    problem: { title: "Test problem", description: "A sufficiently detailed test problem", industry: "test", constraints: [] },
    artifact: { object_key: "tenant-a/job/source.json", storage_profile: "private", artifact_sha256: sourceSha, content_type: "application/json", size_bytes: artifact.length },
    stages: Array.from({ length: 21 }, (_, i) => ({
      stage_number: i + 1, stage_name: `stage-${i + 1}`, status: "PASSED",
      duration_ms: 1, source_sha256: sourceSha, customer_evidence: {}, reason: null,
      recorded_at: "2026-12-03T00:00:00.000Z",
    })),
  };
  const evidenceBundleSha = sha(canonicalEnterpriseVerifierJson(bundle));
  return {
    bundle,
    evidence_bundle_sha256: evidenceBundleSha,
    source_artifact_base64: artifact.toString("base64"),
  };
}

test("independent verifier recomputes bundle and artifact digests but never upgrades integrity into factual proof", () => {
  const result = assessEnterpriseVerificationInput(fixture(), "verifier-a");
  assert.equal(result.state, "ASSESSMENT_COMPLETE");
  assert.equal(result.integrity, "VERIFIED");
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.release_authorization, "BLOCKED");
  assert.equal(result.attestation, "NOT_ISSUED");
  assert.equal(result.checks.ordered_stage_receipts, "PASSED");
  assert.equal(result.checks.deterministic_financial_claims, "PASSED");
  assert.equal(result.deterministic_financial_claims?.state, "PASSED");
  assert.equal(result.deterministic_financial_claims?.checks.length, 3);
  assert.equal(result.deterministic_financial_claims?.customerInputs, "CUSTOMER_ASSERTED_NOT_INDEPENDENTLY_VERIFIED");
});

test("independent verifier blocks source artifact tampering", () => {
  const input = fixture();
  input.source_artifact_base64 = Buffer.from("tampered").toString("base64");
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.integrity, "FAILED");
  assert.ok(result.blockers.includes("SOURCE_ARTIFACT_DIGEST_OR_SIZE_MISMATCH"));
});

test("independent verifier blocks stage receipt gaps and worker/verifier identity reuse", () => {
  const input = fixture();
  input.bundle.stages.pop();
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const missingStage = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(missingStage.state, "ASSESSMENT_BLOCKED");
  assert.ok(missingStage.blockers.includes("21_ORDERED_SOURCE_BOUND_PASSED_STAGE_RECEIPTS_REQUIRED"));

  const sameIdentity = assessEnterpriseVerificationInput(fixture(), "worker-a");
  assert.equal(sameIdentity.state, "ASSESSMENT_BLOCKED");
  assert.ok(sameIdentity.blockers.includes("TENANT_JOB_OR_ARTIFACT_BINDING_INVALID"));
});

test("independent verifier catches altered pricing arithmetic without promoting customer assertions to proof", () => {
  const input = fixture();
  const artifact = JSON.parse(Buffer.from(input.source_artifact_base64, "base64").toString("utf8"));
  artifact.financialAssessment.arithmetic.firstYearTotalUsd = 44000;
  const bytes = Buffer.from(JSON.stringify(artifact));
  input.source_artifact_base64 = bytes.toString("base64");
  input.bundle.source_sha256 = sha(bytes);
  input.bundle.artifact.artifact_sha256 = input.bundle.source_sha256;
  input.bundle.artifact.size_bytes = bytes.length;
  for (const stage of input.bundle.stages) stage.source_sha256 = input.bundle.source_sha256;
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.integrity, "VERIFIED");
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.checks.deterministic_financial_claims, "FAILED");
  assert.ok(result.blockers.includes("DETERMINISTIC_FINANCIAL_ARITHMETIC_CHECK_FAILED"));
  assert.equal(result.release_authorization, "BLOCKED");
});

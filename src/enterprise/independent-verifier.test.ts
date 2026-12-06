import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { assessEnterpriseVerificationInput, assessProblemSolution, canonicalEnterpriseVerifierJson } from "./independent-verifier.js";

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


test("independent verifier accepts exactly problem variables and solution only", () => {
  const result = assessProblemSolution({
    variables: { title: "Colossus noise monitoring", description: "Build a calibrated noise and vibration monitoring system", desiredOutcomes: ["reduce noise exposure"] },
    solution: {
      solutionId: "SOL-1",
      rootCauseAnalysis: "Noise and vibration causes remain hypotheses until measured.",
      architecture: ["Calibrated sensor ingestion", "Site-specific compliance assessment"],
      implementationSequence: ["Collect calibrated sensor readings", "Compare with applicable permit limits"],
      expectedOutcomes: [{ statement: "reduce noise exposure", status: "PROPOSED_NOT_REALIZED" }],
      verificationCriteria: ["Independent acoustic measurements"],
    },
  }, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_COMPLETE");
  assert.equal(result.integrity, "VERIFIED");
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.checks.exact_two_field_contract, "PASSED");
  assert.equal(result.release_authorization, "BLOCKED");
});

test("independent verifier rejects any payload fields beyond variables and solution", () => {
  const result = assessProblemSolution({
    variables: { title: "Test problem", description: "Test description" },
    solution: { solutionId: "SOL-1", rootCauseAnalysis: "Unknown", architecture: ["A"], implementationSequence: ["B"], verificationCriteria: ["C"] },
    tenant_id: "must-not-be-sent",
  }, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.ok(result.blockers.includes("REQUEST_MUST_CONTAIN_ONLY_VARIABLES_AND_SOLUTION"));
});

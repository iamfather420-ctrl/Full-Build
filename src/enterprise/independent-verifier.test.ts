import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { assessEnterpriseVerificationInput, assessProblemSolution, canonicalEnterpriseVerifierJson } from "./independent-verifier.js";

const sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");

function fixture() {
  const engineering_spec = {
    businessProblemTitle: "Candidate",
    industry: "test",
    completeProblemDescription: "Candidate source description",
    operatingEnvironment: "Synthetic verifier test environment.",
    requiredSystemCapabilities: "Validate source-bound intake requirements.",
    requiredInputsDataSources: "Synthetic fixture records.",
    processingDecisionLogic: "Check the exact structured specification.",
    integrationInterfaceRequirements: "No external integrations.",
    securityPrivacyAuthorization: "Tenant-scoped test only.",
    functionalRequirements: "Preserve all required fields.",
    nonfunctionalRequirements: "Deterministic and bounded.",
    constraintsProhibitedBehaviors: "Do not infer factual proof.",
    failureHandlingRecovery: "Block missing sections.",
    requiredOutputsDeliverables: "Structured verifier receipt.",
    verificationAcceptanceCriteria: "All 17 sections are present.",
    productionDeploymentRequirements: "Test-only fixture.",
    finalEndResult: "A passing synthetic verifier fixture.",
  };
  const artifact = Buffer.from(JSON.stringify({ title: "Candidate", description: "Candidate source description", industry: "test", engineering_spec, financialAssessment: {
    customerProvided: { stuckAnnualContractUsd: 150000, estimatedInternalDevelopmentCostUsd: 50000, estimatedBottleneckWeeks: 6 },
    proposedCommercialModel: { upfrontUsd: 15000, monthlyUsd: 2500, firstYearTotalUsd: 45000 },
    arithmetic: { firstYearTotalUsd: 45000, firstYearPriceVsInternalBuildEstimateDifferenceUsd: 5000, firstYearPriceAsPercentOfAtRiskArr: 30 }
  } }));
  const sourceSha = sha(artifact);
  const candidate = Buffer.from("export default async function(input) { return { ok: true, value: input.value }; }");
  const candidateSha = sha(candidate);
  const candidateId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const grantId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const bundle = {
    tenant_id: "tenant-a",
    job_id: "123e4567-e89b-42d3-a456-426614174000",
    worker_id: "worker-a",
    source_sha256: sourceSha,
    problem: { title: "Test problem", description: "A sufficiently detailed test problem", industry: "test", constraints: [] },
    artifact: { object_key: "tenant-a/job/source.json", storage_profile: "private", artifact_sha256: sourceSha, content_type: "application/json", size_bytes: artifact.length },
    jit_candidate: {
      candidate_id: candidateId,
      object_key: "tenant-a/job/candidate.js",
      storage_profile: "private",
      artifact_sha256: candidateSha,
      content_type: "text/plain",
      artifact_format: "node-esm-default-function-v1",
      runtime_policy_sha256: "e".repeat(64),
      size_bytes: candidate.length,
    },
    customer_test: {
      receipt_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      grant_id: grantId,
      candidate_id: candidateId,
      guest_run_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      artifact_sha256: candidateSha,
      outcome: "SUCCEEDED",
      passed: true,
      receipt: {
        solutionJobId: "123e4567-e89b-42d3-a456-426614174000",
        grantId,
        candidateId,
        trialStage: 4,
        artifactSha256: candidateSha,
        passed: true,
        status: "SUCCEEDED",
        independentVerification: "NOT_PERFORMED",
        purchaseAuthorized: false,
        releaseAuthorized: false,
        sourceDownloadAllowed: false,
      },
      created_at: "2026-12-03T00:00:00.000Z",
    },
    stages: Array.from({ length: 21 }, (_, i) => ({
      stage_number: i + 1, stage_name: `stage-${i + 1}`, status: "PASSED",
      duration_ms: 1, source_sha256: sourceSha, customer_evidence: {}, reason: null,
      recorded_at: "2026-12-03T00:00:00.000Z",
    })),
  };
  bundle.stages[5].customer_evidence = {
    customer_code_executed: false,
    sandbox_started: false,
    jit_artifact_execution_verified: true,
    jit_artifact_execution_state: "EXECUTED",
    jit_artifact_sha256: "a".repeat(64),
    jit_artifact_problem_id: "PRB-0123456789abcdef01234567",
    jit_artifact_execution_boundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
    jit_artifact_valid_record_outcome: "PASS",
    jit_artifact_invalid_record_outcome: "FAIL",
    jit_artifact_required_entity_count: 2,
    jit_artifact_missing_field_rejected: true,
    jit_artifact_valid_duration_ms: 2,
    jit_artifact_invalid_duration_ms: 1,
    production_authorized: false,
    delivery: "BLOCKED",
  };
  const firstPartyRecord = {
    schema: "solvex.first-party-engine-evidence.v1",
    tenant_id: bundle.tenant_id,
    job_id: bundle.job_id,
    source_sha256: bundle.source_sha256,
    receipts: bundle.stages.slice(0, 13).map(stage => ({
      stage_number: stage.stage_number,
      status: stage.status,
      duration_ms: stage.duration_ms,
      source_sha256: stage.source_sha256,
      customer_evidence: stage.customer_evidence,
      reason: stage.reason,
    })),
  };
  bundle.stages[13].customer_evidence = {
    first_party_engine_evidence_verified: true,
    evidence_receipt_schema: firstPartyRecord.schema,
    evidence_receipt_count: 13,
    evidence_receipt_sha256: sha(canonicalEnterpriseVerifierJson(firstPartyRecord)),
    job_binding_verified: true,
    source_binding_verified: true,
    formal_proof_receipt_verified: true,
    certificate_binding_verified: true,
    deterministic_replay_verified: true,
  };
  const evidenceBundleSha = sha(canonicalEnterpriseVerifierJson(bundle));
  return {
    bundle,
    evidence_bundle_sha256: evidenceBundleSha,
    source_artifact_base64: artifact.toString("base64"),
    jit_candidate_base64: candidate.toString("base64"),
    jit_candidate_sha256: candidateSha,
    jit_candidate_size_bytes: candidate.length,
  };
}

test("independent verifier recomputes bundle and artifact digests but never upgrades integrity into factual proof", () => {
  const result = assessEnterpriseVerificationInput(fixture(), "verifier-a");
  assert.equal(result.state, "ASSESSMENT_COMPLETE");
  assert.equal(result.integrity, "VERIFIED");
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.release_authorization, "BLOCKED");
  assert.equal(result.attestation, "NOT_ISSUED");
  assert.equal(result.checks.engineering_spec_integrity, "PASSED");
  assert.equal(result.checks.jit_candidate_digest, "PASSED");
  assert.equal(result.checks.customer_stage4_test, "PASSED");
  assert.equal(result.jit_candidate_sha256, sha(Buffer.from("export default async function(input) { return { ok: true, value: input.value }; }")));
  assert.equal(result.checks.ordered_stage_receipts, "PASSED");
  assert.equal(result.checks.jit_artifact_execution, "PASSED");
  assert.equal(result.checks.first_party_engine_evidence, "PASSED");
  assert.equal(result.checks.independent_customer_evidence, "NOT_RUN");
  assert.equal(result.checks.deterministic_financial_claims, "PASSED");
  assert.equal(result.deterministic_financial_claims?.state, "PASSED");
  assert.equal(result.deterministic_financial_claims?.checks.length, 3);
  assert.equal(result.deterministic_financial_claims?.customerInputs, "CUSTOMER_ASSERTED_NOT_INDEPENDENTLY_VERIFIED");
});

test("independent verifier requires a persisted Stage 4 receipt for the exact candidate", () => {
  const input = fixture();
  input.bundle.customer_test.receipt.artifactSha256 = "0".repeat(64);
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.customer_stage4_test, "FAILED");
  assert.ok(result.blockers.includes("CUSTOMER_STAGE4_TEST_RECEIPT_INVALID_OR_ARTIFACT_MISMATCH"));
});

test("independent verifier rejects a Stage 4 receipt bound to another candidate", () => {
  const input = fixture();
  input.bundle.customer_test.candidate_id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  input.bundle.customer_test.receipt.candidateId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.customer_stage4_test, "FAILED");
  assert.ok(result.blockers.includes("CUSTOMER_STAGE4_TEST_RECEIPT_INVALID_OR_ARTIFACT_MISMATCH"));
});

test("independent verifier recomputes exact JIT candidate bytes and digest", () => {
  const input = fixture();
  input.jit_candidate_base64 = Buffer.from("tampered candidate").toString("base64");
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.jit_candidate_digest, "FAILED");
  assert.ok(result.blockers.includes("JIT_CANDIDATE_DIGEST_OR_POLICY_MISMATCH"));
});

test("independent verifier blocks a missing exact JIT execution receipt", () => {
  const input = fixture();
  delete (input.bundle.stages[5].customer_evidence as Record<string, unknown>).jit_artifact_execution_verified;
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.jit_artifact_execution, "FAILED");
  assert.ok(result.blockers.includes("JIT_ARTIFACT_EXECUTION_RECEIPT_INVALID"));
});

test("independent verifier rejects a modified first-party engine receipt", () => {
  const input = fixture();
  (input.bundle.stages[13].customer_evidence as Record<string, unknown>).evidence_receipt_sha256 = "0".repeat(64);
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.integrity, "FAILED");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.first_party_engine_evidence, "FAILED");
  assert.ok(result.blockers.includes("FIRST_PARTY_ENGINE_EVIDENCE_RECEIPT_INVALID"));
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.release_authorization, "BLOCKED");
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
  const firstPartyRecord = {
    schema: "solvex.first-party-engine-evidence.v1",
    tenant_id: input.bundle.tenant_id,
    job_id: input.bundle.job_id,
    source_sha256: input.bundle.source_sha256,
    receipts: input.bundle.stages.slice(0, 13).map(stage => ({
      stage_number: stage.stage_number,
      status: stage.status,
      duration_ms: stage.duration_ms,
      source_sha256: stage.source_sha256,
      customer_evidence: stage.customer_evidence,
      reason: stage.reason,
    })),
  };
  (input.bundle.stages[13].customer_evidence as Record<string, unknown>).evidence_receipt_sha256 =
    sha(canonicalEnterpriseVerifierJson(firstPartyRecord));
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.integrity, "VERIFIED");
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.checks.deterministic_financial_claims, "FAILED");
  assert.ok(result.blockers.includes("DETERMINISTIC_FINANCIAL_ARITHMETIC_CHECK_FAILED"));
  assert.equal(result.release_authorization, "BLOCKED");
});

test("accepts exactly variables and solution and keeps factual verdict unverified", () => {
  const result = assessProblemSolution({
    variables: { title: "Customer-provided problem", description: "A customer-provided problem statement", desiredOutcomes: ["customer-defined outcome"] },
    solution: { solutionKind: "EXPLORATORY_PROBLEM_ANALYSIS", recommendation: "A candidate response requiring evidence",
      problemRestatement: { title: "Customer-provided problem", description: "A customer-provided problem statement" },
      requiredNextInputs: ["Evidence required to assess the candidate"] },
  }, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_COMPLETE");
  assert.equal(result.checks.exact_two_field_contract, "PASSED");
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.release_authorization, "BLOCKED");
});
test("rejects verifier payloads with fields beyond variables and solution", () => {
  const result = assessProblemSolution({ variables: { title: "Test", description: "Test" }, solution: {}, tenant_id: "extra" }, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.ok(result.blockers.includes("REQUEST_MUST_CONTAIN_ONLY_VARIABLES_AND_SOLUTION"));
});

test("independent verifier blocks a source artifact that omits any 17-section engineering specification", () => {
  const input = fixture();
  const artifact = JSON.parse(Buffer.from(input.source_artifact_base64, "base64").toString("utf8"));
  delete artifact.engineering_spec;
  const bytes = Buffer.from(JSON.stringify(artifact));
  const sourceSha256 = sha(bytes);
  input.source_artifact_base64 = bytes.toString("base64");
  input.bundle.source_sha256 = sourceSha256;
  input.bundle.artifact.artifact_sha256 = sourceSha256;
  input.bundle.artifact.size_bytes = bytes.length;
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.engineering_spec_integrity, "FAILED");
  assert.ok(result.blockers.includes("ENGINEERING_SPEC_MISSING_OR_INVALID"));
});

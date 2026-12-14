import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { assessEnterpriseVerificationInput, assessProblemSolution, canonicalEnterpriseVerifierJson } from "./independent-verifier.js";

const sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");

function fixture() {
  const artifact = Buffer.from(JSON.stringify({ title: "Candidate", status: "DRAFT" }));
  const sourceSha = sha(artifact);
  const candidate = Buffer.from("export default async function(input) { return { ok: true, value: input.value }; }");
  const candidateSha = sha(candidate);
  const candidateId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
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
      grant_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      candidate_id: candidateId,
      guest_run_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      artifact_sha256: candidateSha,
      outcome: "SUCCEEDED",
      passed: true,
      receipt: {
        solutionJobId: "123e4567-e89b-42d3-a456-426614174000",
        grantId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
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
  assert.equal(result.checks.customer_stage4_test, "PASSED");
  assert.equal(result.checks.ordered_stage_receipts, "PASSED");
  assert.equal(result.checks.first_party_engine_evidence, "PASSED");
  assert.equal(result.checks.independent_customer_evidence, "NOT_RUN");
});

test("independent verifier requires Stage 4 receipt to match the exact Stage 5 artifact digest", () => {
  const input = fixture();
  input.bundle.customer_test.receipt.artifactSha256 = "0".repeat(64);
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.customer_stage4_test, "FAILED");
  assert.ok(result.blockers.includes("CUSTOMER_STAGE4_TEST_RECEIPT_INVALID_OR_ARTIFACT_MISMATCH"));
});

test("independent verifier recomputes the exact JIT candidate bytes before accepting Stage 4", () => {
  const input = fixture();
  input.jit_candidate_base64 = Buffer.from("export default async function() { return false; }").toString("base64");
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.checks.jit_candidate_digest, "FAILED");
  assert.ok(result.blockers.includes("JIT_CANDIDATE_DIGEST_OR_POLICY_MISMATCH"));
});

test("independent verifier blocks a modified first-party engine receipt", () => {
  const input = fixture();
  (input.bundle.stages[13].customer_evidence as Record<string, unknown>).evidence_receipt_sha256 = "0".repeat(64);
  input.evidence_bundle_sha256 = sha(canonicalEnterpriseVerifierJson(input.bundle));
  const result = assessEnterpriseVerificationInput(input, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.equal(result.integrity, "FAILED");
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

test("accepts exact problem variables and Kinetic solution only", () => {
  const result = assessProblemSolution({
    variables: { title: "xAI Colossus environmental noise and vibration management", description: "Build a site-specific noise and vibration monitoring operating system." },
    solution: { solutionKind: "EXPLORATORY_PROBLEM_ANALYSIS", recommendation: "A candidate for Colossus noise and vibration monitoring.",
      problemRestatement: { title: "xAI Colossus environmental noise and vibration management" } },
  }, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_COMPLETE");
  assert.equal(result.checks.exact_two_field_contract, "PASSED");
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.release_authorization, "BLOCKED");
});
test("rejects payload fields beyond variables and solution", () => {
  const result = assessProblemSolution({ variables: { title: "Test", description: "Test" }, solution: {}, tenant_id: "extra" }, "verifier-a");
  assert.equal(result.state, "ASSESSMENT_BLOCKED");
  assert.ok(result.blockers.includes("REQUEST_MUST_CONTAIN_ONLY_VARIABLES_AND_SOLUTION"));
});

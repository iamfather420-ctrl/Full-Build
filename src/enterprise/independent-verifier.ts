import { createHash, createPrivateKey, randomBytes, sign as signEd25519 } from "node:crypto";
import { serializeEnterpriseVerifierClaims, type EnterpriseVerifierAttestationClaims } from "./verifier-boundary.js";

type JsonRecord = Record<string, unknown>;
const SHA256 = /^[a-f0-9]{64}$/;

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as JsonRecord)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, child]) => [key, normalize(child)]));
  }
  return value;
}

export function canonicalEnterpriseVerifierJson(value: unknown): string {
  return JSON.stringify(normalize(value));
}

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function record(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export interface IndependentVerifierAssessment {
  state: "ASSESSMENT_COMPLETE" | "ASSESSMENT_BLOCKED";
  integrity: "VERIFIED" | "FAILED";
  factual_verdict: "UNVERIFIED";
  release_authorization: "BLOCKED";
  attestation: "NOT_ISSUED";
  verifier_id: string;
  job_id?: string;
  source_sha256?: string;
  jit_candidate_sha256?: string;
  evidence_bundle_sha256?: string;
  blockers: string[];
  checks: Record<string, "PASSED" | "FAILED" | "NOT_RUN">;
}

/**
 * Independent structural verifier. It recomputes the evidence-bundle and source
 * artifact digests and checks the tenant/job/source binding and all 21 ordered
 * stage receipts. It deliberately does NOT claim factual truth: stage receipts
 * and worker-authored artifacts are not independent customer evidence.
 */
export function assessEnterpriseVerificationInput(
  input: unknown,
  verifierId: string,
): IndependentVerifierAssessment {
  const checks: Record<string, "PASSED" | "FAILED" | "NOT_RUN"> = {
    input_shape: "NOT_RUN",
    tenant_job_binding: "NOT_RUN",
    source_artifact_digest: "NOT_RUN",
    jit_candidate_digest: "NOT_RUN",
    evidence_bundle_digest: "NOT_RUN",
    customer_stage4_test: "NOT_RUN",
    ordered_stage_receipts: "NOT_RUN",
    first_party_engine_evidence: "NOT_RUN",
    independent_customer_evidence: "NOT_RUN",
  };
  const blocked = (blockers: string[], fields: Partial<IndependentVerifierAssessment> = {}): IndependentVerifierAssessment => ({
    state: "ASSESSMENT_BLOCKED",
    integrity: "FAILED",
    factual_verdict: "UNVERIFIED",
    release_authorization: "BLOCKED",
    attestation: "NOT_ISSUED",
    verifier_id: verifierId,
    blockers,
    checks,
    ...fields,
  });
  if (!record(input) || !record(input.bundle) ||
      typeof input.source_artifact_base64 !== "string" ||
      typeof input.jit_candidate_base64 !== "string" || input.jit_candidate_base64.length > 14 * 1024 * 1024 ||
      typeof input.jit_candidate_sha256 !== "string" || !SHA256.test(input.jit_candidate_sha256) ||
      !Number.isSafeInteger(input.jit_candidate_size_bytes) || Number(input.jit_candidate_size_bytes) < 1 || Number(input.jit_candidate_size_bytes) > 10 * 1024 * 1024 ||
      typeof input.evidence_bundle_sha256 !== "string" ||
      !SHA256.test(input.evidence_bundle_sha256) ||
      typeof verifierId !== "string" || !verifierId.trim()) {
    return blocked(["VERIFIER_INPUT_SHAPE_INVALID"]);
  }
  const bundle = input.bundle;
  const artifact = bundle.artifact;
  const jitCandidate = bundle.jit_candidate;
  const stages = bundle.stages;
  checks.input_shape = "PASSED";
  if (typeof bundle.tenant_id !== "string" || !bundle.tenant_id.trim() ||
      typeof bundle.job_id !== "string" || !bundle.job_id.trim() ||
      typeof bundle.worker_id !== "string" || !bundle.worker_id.trim() ||
      verifierId === bundle.worker_id ||
      !record(artifact) || !record(jitCandidate) ||
      typeof jitCandidate.candidate_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jitCandidate.candidate_id) ||
      !Array.isArray(stages) ||
      typeof bundle.source_sha256 !== "string" || !SHA256.test(bundle.source_sha256) ||
      artifact.artifact_sha256 !== bundle.source_sha256 ||
      !Number.isSafeInteger(artifact.size_bytes) || Number(artifact.size_bytes) < 1 ||
      Number(artifact.size_bytes) > 20 * 1024 * 1024) {
    return blocked(["TENANT_JOB_OR_ARTIFACT_BINDING_INVALID"], {
      job_id: typeof bundle.job_id === "string" ? bundle.job_id : undefined,
    });
  }
  checks.tenant_job_binding = "PASSED";
  let artifactBytes: Buffer;
  try {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.source_artifact_base64)) {
      return blocked(["SOURCE_ARTIFACT_ENCODING_INVALID"]);
    }
    artifactBytes = Buffer.from(input.source_artifact_base64, "base64");
  } catch {
    return blocked(["SOURCE_ARTIFACT_ENCODING_INVALID"]);
  }
  if (artifactBytes.length !== Number(artifact.size_bytes) ||
      sha256(artifactBytes) !== bundle.source_sha256) {
    checks.source_artifact_digest = "FAILED";
    return blocked(["SOURCE_ARTIFACT_DIGEST_OR_SIZE_MISMATCH"]);
  }
  checks.source_artifact_digest = "PASSED";
  let jitCandidateBytes: Buffer;
  try {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.jit_candidate_base64)) {
      return blocked(["JIT_CANDIDATE_ENCODING_INVALID"]);
    }
    jitCandidateBytes = Buffer.from(input.jit_candidate_base64, "base64");
  } catch {
    return blocked(["JIT_CANDIDATE_ENCODING_INVALID"]);
  }
  const candidateDigest = sha256(jitCandidateBytes);
  if (jitCandidateBytes.length !== Number(input.jit_candidate_size_bytes) ||
      jitCandidateBytes.length !== Number(jitCandidate.size_bytes) ||
      candidateDigest !== input.jit_candidate_sha256 ||
      candidateDigest !== jitCandidate.artifact_sha256 ||
      jitCandidate.content_type !== "text/plain" ||
      jitCandidate.artifact_format !== "node-esm-default-function-v1" ||
      typeof jitCandidate.runtime_policy_sha256 !== "string" ||
      !SHA256.test(jitCandidate.runtime_policy_sha256)) {
    checks.jit_candidate_digest = "FAILED";
    return blocked(["JIT_CANDIDATE_DIGEST_OR_POLICY_MISMATCH"]);
  }
  checks.jit_candidate_digest = "PASSED";
  if (sha256(canonicalEnterpriseVerifierJson(bundle)) !== input.evidence_bundle_sha256) {
    checks.evidence_bundle_digest = "FAILED";
    return blocked(["EVIDENCE_BUNDLE_DIGEST_MISMATCH"]);
  }
  checks.evidence_bundle_digest = "PASSED";

  // Stage 5 must independently inspect the persisted Stage 4 customer test receipt
  // and confirm it belongs to this exact immutable artifact, not merely this job.
  const customerTest = bundle.customer_test;
  const customerTestReceipt = record(customerTest) ? customerTest.receipt : null;
  const customerStage4Verified =
    record(customerTest) &&
    typeof customerTest.receipt_id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(customerTest.receipt_id) &&
    typeof customerTest.guest_run_id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(customerTest.guest_run_id) &&
    typeof customerTest.grant_id === "string" &&
    typeof customerTest.candidate_id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(customerTest.grant_id) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(customerTest.candidate_id) &&
    customerTest.candidate_id === jitCandidate.candidate_id &&
    customerTest.artifact_sha256 === jitCandidate.artifact_sha256 &&
    customerTest.outcome === "SUCCEEDED" &&
    customerTest.passed === true &&
    record(customerTestReceipt) &&
    customerTestReceipt.solutionJobId === bundle.job_id &&
    customerTestReceipt.grantId === customerTest.grant_id &&
    customerTestReceipt.candidateId === customerTest.candidate_id &&
    customerTestReceipt.trialStage === 4 &&
    customerTestReceipt.artifactSha256 === jitCandidate.artifact_sha256 &&
    customerTestReceipt.passed === true &&
    customerTestReceipt.status === "SUCCEEDED" &&
    customerTestReceipt.independentVerification === "NOT_PERFORMED" &&
    customerTestReceipt.purchaseAuthorized === false &&
    customerTestReceipt.releaseAuthorized === false &&
    customerTestReceipt.sourceDownloadAllowed === false;
  checks.customer_stage4_test = customerStage4Verified ? "PASSED" : "FAILED";
  if (!customerStage4Verified) {
    return blocked(["CUSTOMER_STAGE4_TEST_RECEIPT_INVALID_OR_ARTIFACT_MISMATCH"], {
      job_id: String(bundle.job_id),
      source_sha256: String(bundle.source_sha256),
      evidence_bundle_sha256: input.evidence_bundle_sha256,
    });
  }

  if (stages.length !== 21 || stages.some((stage, index) =>
    !record(stage) ||
    stage.stage_number !== index + 1 ||
    stage.status !== "PASSED" ||
    stage.source_sha256 !== bundle.source_sha256 ||
    typeof stage.stage_name !== "string" ||
    !Number.isFinite(stage.duration_ms) ||
    !record(stage.customer_evidence))) {
    checks.ordered_stage_receipts = "FAILED";
    return blocked(["21_ORDERED_SOURCE_BOUND_PASSED_STAGE_RECEIPTS_REQUIRED"]);
  }
  checks.ordered_stage_receipts = "PASSED";
  // Reconstruct Stage 14 from the persisted first-party worker receipts.
  // This verifies SOLVEX's recorded execution chain, not external claim truth.
  const stage14Evidence = stages[13].customer_evidence;
  const firstPartyRecord = {
    schema: "solvex.first-party-engine-evidence.v1",
    tenant_id: String(bundle.tenant_id),
    job_id: String(bundle.job_id),
    source_sha256: String(bundle.source_sha256),
    receipts: stages.slice(0, 13).map((stage) => ({
      stage_number: stage.stage_number,
      status: stage.status,
      duration_ms: stage.duration_ms,
      source_sha256: stage.source_sha256,
      customer_evidence: stage.customer_evidence,
      reason: stage.reason ?? null,
    })),
  };
  const firstPartyReceiptSha256 = sha256(canonicalEnterpriseVerifierJson(firstPartyRecord));
  const firstPartyVerified =
    stage14Evidence.first_party_engine_evidence_verified === true &&
    stage14Evidence.evidence_receipt_schema === firstPartyRecord.schema &&
    stage14Evidence.evidence_receipt_count === 13 &&
    stage14Evidence.evidence_receipt_sha256 === firstPartyReceiptSha256 &&
    stage14Evidence.job_binding_verified === true &&
    stage14Evidence.source_binding_verified === true &&
    stage14Evidence.formal_proof_receipt_verified === true &&
    stage14Evidence.certificate_binding_verified === true &&
    stage14Evidence.deterministic_replay_verified === true;
  checks.first_party_engine_evidence = firstPartyVerified ? "PASSED" : "FAILED";
  checks.independent_customer_evidence = "NOT_RUN";
  return {
    state: firstPartyVerified ? "ASSESSMENT_COMPLETE" : "ASSESSMENT_BLOCKED",
    integrity: firstPartyVerified ? "VERIFIED" : "FAILED",
    factual_verdict: "UNVERIFIED",
    release_authorization: "BLOCKED",
    attestation: "NOT_ISSUED",
    verifier_id: verifierId,
    job_id: String(bundle.job_id),
    source_sha256: String(bundle.source_sha256),
    jit_candidate_sha256: candidateDigest,
    evidence_bundle_sha256: input.evidence_bundle_sha256,
    blockers: [
      ...(firstPartyVerified ? [] : ["FIRST_PARTY_ENGINE_EVIDENCE_RECEIPT_INVALID"]),
      "FACTUAL_CLAIMS_NOT_INDEPENDENTLY_CORROBORATED",
      "PRODUCTION_VERIFIER_SIGNING_CUSTODY_NOT_CONFIGURED",
      "HUMAN_RELEASE_AUTHORIZATION_NOT_GRANTED",
    ],
    checks,
  };
}

const VERIFIER_PROFILE_DIGEST = /^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i;
const VERIFIER_JOB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function enterpriseVerifierSigningStatus(): "READY_FOR_CONFIGURED_PROFILE_PIN" | "DISABLED" {
  const privatePem = process.env.SOLVEX_VERIFIER_SIGNING_PRIVATE_KEY_PEM ?? "";
  const keyId = process.env.SOLVEX_VERIFIER_SIGNING_KEY_ID?.trim() ?? "";
  const issuer = process.env.SOLVEX_VERIFIER_ISSUER?.trim() ?? "";
  const audience = process.env.SOLVEX_VERIFIER_AUDIENCE?.trim() ?? "";
  const profile = process.env.SOLVEX_VERIFIER_PROFILE_DIGEST?.trim() ?? "";
  if (!privatePem || !keyId || !issuer || !audience || !VERIFIER_PROFILE_DIGEST.test(profile)) return "DISABLED";
  try {
    return createPrivateKey(privatePem).asymmetricKeyType === "ed25519"
      ? "READY_FOR_CONFIGURED_PROFILE_PIN" : "DISABLED";
  } catch {
    return "DISABLED";
  }
}

/**
 * Sign only the independently recomputed structural-integrity result.
 * This token does not establish factual truth or authorize release.
 * A real immutable OCI image digest and separately provisioned Ed25519 key are
 * mandatory; a source commit SHA is not accepted as an image digest.
 */
export function issueEnterpriseVerifierIntegrityAttestation(input: {
  bundle: JsonRecord;
  evidenceBundleSha256: string;
  verifierId: string;
  assessment: IndependentVerifierAssessment;
}): string | null {
  if (input.assessment.state !== "ASSESSMENT_COMPLETE" ||
      input.assessment.integrity !== "VERIFIED" ||
      input.assessment.factual_verdict !== "UNVERIFIED" ||
      input.assessment.release_authorization !== "BLOCKED" ||
      input.assessment.attestation !== "NOT_ISSUED") return null;

  const bundle = input.bundle;
  const privatePem = process.env.SOLVEX_VERIFIER_SIGNING_PRIVATE_KEY_PEM ?? "";
  const keyId = process.env.SOLVEX_VERIFIER_SIGNING_KEY_ID?.trim() ?? "";
  const issuer = process.env.SOLVEX_VERIFIER_ISSUER?.trim() ?? "";
  const audience = process.env.SOLVEX_VERIFIER_AUDIENCE?.trim() ?? "";
  const profile = process.env.SOLVEX_VERIFIER_PROFILE_DIGEST?.trim() ?? "";
  const tenantId = typeof bundle.tenant_id === "string" ? bundle.tenant_id : "";
  const jobId = typeof bundle.job_id === "string" ? bundle.job_id : "";
  const workerId = typeof bundle.worker_id === "string" ? bundle.worker_id : "";
  const sourceSha256 = typeof bundle.source_sha256 === "string" ? bundle.source_sha256 : "";
  if (!privatePem || !keyId || !issuer || !audience ||
      !VERIFIER_PROFILE_DIGEST.test(profile) ||
      !tenantId || tenantId.length > 128 ||
      !VERIFIER_JOB_UUID.test(jobId) ||
      !workerId || workerId.length > 160 ||
      workerId === input.verifierId ||
      !SHA256.test(sourceSha256) ||
      !SHA256.test(input.evidenceBundleSha256) ||
      !input.verifierId || input.verifierId.length > 160 ||
      input.verifierId !== process.env.SOLVEX_VERIFIER_ID) return null;

  try {
    const privateKey = createPrivateKey(privatePem);
    if (privateKey.asymmetricKeyType !== "ed25519") return null;
    const now = Math.floor(Date.now() / 1000);
    const claims: EnterpriseVerifierAttestationClaims = {
      v: 1,
      iss: issuer,
      aud: audience,
      sub: input.verifierId,
      scope: "enterprise:evidence:verify",
      tenant_id: tenantId,
      job_id: jobId,
      worker_id: workerId,
      verifier_id: input.verifierId,
      verifier_profile: profile,
      source_sha256: sourceSha256,
      evidence_bundle_sha256: input.evidenceBundleSha256,
      verdict: "VERIFIED",
      nonce: randomBytes(32).toString("base64url"),
      iat: now,
      exp: now + 120,
      kid: keyId,
    };
    const payload = Buffer.from(serializeEnterpriseVerifierClaims(claims), "utf8");
    const signature = signEd25519(null, payload, privateKey);
    return `${payload.toString("base64url")}.${signature.toString("base64url")}`;
  } catch {
    return null;
  }
}

/** Accept only the problem variables and exact candidate solution at the independent boundary. */
export function assessProblemSolution(input: unknown, verifierId: string): {
  state: "ASSESSMENT_COMPLETE" | "ASSESSMENT_BLOCKED"; integrity: "VERIFIED" | "FAILED";
  factual_verdict: "UNVERIFIED"; release_authorization: "BLOCKED"; attestation: "NOT_ISSUED";
  verifier_id: string; checks: Record<string, "PASSED" | "FAILED">; blockers: string[];
} {
  const checks: Record<string, "PASSED" | "FAILED"> = {
    exact_two_field_contract: "FAILED", problem_variables: "FAILED",
    candidate_solution: "FAILED", problem_solution_traceability: "FAILED",
  };
  const blocked = (blockers: string[]) => ({
    state: "ASSESSMENT_BLOCKED" as const, integrity: "FAILED" as const,
    factual_verdict: "UNVERIFIED" as const, release_authorization: "BLOCKED" as const,
    attestation: "NOT_ISSUED" as const, verifier_id: verifierId, checks, blockers,
  });
  if (!record(input) || Object.keys(input).length !== 2 ||
      !Object.prototype.hasOwnProperty.call(input, "variables") ||
      !Object.prototype.hasOwnProperty.call(input, "solution")) {
    return blocked(["REQUEST_MUST_CONTAIN_ONLY_VARIABLES_AND_SOLUTION"]);
  }
  checks.exact_two_field_contract = "PASSED";
  const variables = input.variables, solution = input.solution;
  if (!record(variables) || typeof variables.title !== "string" || !variables.title.trim() ||
      typeof variables.description !== "string" || !variables.description.trim()) {
    return blocked(["PROBLEM_VARIABLES_INVALID"]);
  }
  checks.problem_variables = "PASSED";
  if (!record(solution) || Object.keys(solution).length === 0 ||
      !["solutionId", "solutionKind", "recommendation"].some((key) => typeof solution[key] === "string" && String(solution[key]).trim()) ||
      !["architecture", "implementationSequence", "operatingPlan", "diagnosis", "problemRestatement", "recommendation"]
        .some((key) => solution[key] !== undefined && solution[key] !== null)) {
    return blocked(["CANDIDATE_SOLUTION_STRUCTURE_INVALID"]);
  }
  checks.candidate_solution = "PASSED";
  const terms = [variables.title, variables.description].join(" ").toLowerCase()
    .split(/[^a-z0-9]+/).filter((term) => term.length >= 5);
  const solutionText = JSON.stringify(solution).toLowerCase();
  if (!terms.some((term) => solutionText.includes(term))) {
    return blocked(["SOLUTION_HAS_NO_DEMONSTRABLE_LINK_TO_PROBLEM_VARIABLES"]);
  }
  checks.problem_solution_traceability = "PASSED";
  return {
    state: "ASSESSMENT_COMPLETE", integrity: "VERIFIED", factual_verdict: "UNVERIFIED",
    release_authorization: "BLOCKED", attestation: "NOT_ISSUED", verifier_id: verifierId, checks,
    blockers: ["FACTUAL_CLAIMS_NOT_PROVEN_BY_VARIABLES_AND_SOLUTION_ALONE",
      "EXTERNAL_EVIDENCE_REQUIRED_FOR_FACTUAL_VERDICT", "HUMAN_RELEASE_AUTHORIZATION_NOT_GRANTED"],
  };
}

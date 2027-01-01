import { createHash } from "node:crypto";
import { validateEnterpriseStageReceipt, type EnterpriseStageReceipt } from "./solution-jobs.js";
import { assessFactualEvidence, type FactualEvidenceTrust } from "./factual-evidence.js";

type JsonRecord = Record<string, unknown>;
const SHA256 = /^[a-f0-9]{64}$/;

const IMAGE_DIGEST = /^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i;
const RECEIPT_KEYS = new Set(["stageNumber", "status", "durationMs", "sourceSha256", "customerEvidence", "reason"]);
const ENGINEERING_SPEC_FIELDS = [
  "businessProblemTitle", "industry", "completeProblemDescription", "operatingEnvironment",
  "requiredSystemCapabilities", "requiredInputsDataSources", "processingDecisionLogic",
  "integrationInterfaceRequirements", "securityPrivacyAuthorization", "functionalRequirements",
  "nonfunctionalRequirements", "constraintsProhibitedBehaviors", "failureHandlingRecovery",
  "requiredOutputsDeliverables", "verificationAcceptanceCriteria", "productionDeploymentRequirements",
  "finalEndResult",
] as const;

function verifyEngineeringSpecification(bytes: Uint8Array): boolean {
  let source: unknown;
  try { source = JSON.parse(Buffer.from(bytes).toString("utf8")); }
  catch { return false; }
  if (!record(source) || !record(source.engineering_spec)) return false;
  const spec = source.engineering_spec;
  const keys = Object.keys(spec);
  if (keys.length !== ENGINEERING_SPEC_FIELDS.length ||
      keys.some(key => !(ENGINEERING_SPEC_FIELDS as readonly string[]).includes(key))) return false;
  let total = 0;
  for (const field of ENGINEERING_SPEC_FIELDS) {
    const value = spec[field];
    if (typeof value !== "string" || !value.trim() || value.length > 12_000) return false;
    total += value.trim().length;
  }
  return total <= 20_000 &&
    typeof spec.businessProblemTitle === "string" && spec.businessProblemTitle === source.title &&
    typeof spec.industry === "string" && typeof source.industry === "string" && spec.industry.startsWith(source.industry) &&
    typeof spec.completeProblemDescription === "string" && spec.completeProblemDescription === source.description;
}

export interface EnterpriseIndependentIntegrityInput {
  source: Uint8Array;
  expectedSourceSha256: string;
  expectedEvidenceBundleSha256: string;
  workerId: string;
  verifierId: string;
  workerProfile: string;
  verifierProfile: string;
  receipts: unknown[];
}

export interface EnterpriseIndependentIntegrityResult {
  state: "INTEGRITY_VALID_REVIEW_REQUIRED" | "BLOCKED";
  sourceSha256: string;
  evidenceBundleSha256: string;
  verifiedStages: number;
  verifierId: string;
  reason?: string;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") { const encoded = JSON.stringify(value); if (encoded === undefined) throw new TypeError("Evidence bundle contains a non-JSON value."); return encoded; }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).filter(key => record[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

function digest(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function blocked(input: EnterpriseIndependentIntegrityInput, reason: string): EnterpriseIndependentIntegrityResult {
  return {
    state: "BLOCKED",
    sourceSha256: "",
    evidenceBundleSha256: "",
    verifiedStages: 0,
    verifierId: input && typeof input.verifierId === "string" ? input.verifierId.slice(0, 160) : "",
    reason: reason.slice(0, 1200),
  };
}

/**
 * Independent integrity checker. It recomputes the source and receipt-bundle
 * hashes and validates all 21 worker receipts. It does NOT decide whether the
 * solution is semantically correct, execute the stages, or issue a signature.
 * A successful result is therefore REVIEW_REQUIRED, never VERIFIED.
 */
export function verifyEnterpriseEvidenceIntegrity(
  input: EnterpriseIndependentIntegrityInput,
): EnterpriseIndependentIntegrityResult {
  if (!input || !(input.source instanceof Uint8Array) || input.source.length < 1 ||
      input.source.length > 20 * 1024 * 1024) return blocked(input, "Source bytes are missing or outside the 20 MiB bound.");
  if (!SHA256.test(input.expectedSourceSha256) || !SHA256.test(input.expectedEvidenceBundleSha256)) {
    return blocked(input, "Expected source or evidence digest is malformed.");
  }
  if (!input.workerId || !input.verifierId || input.workerId === input.verifierId ||
      input.workerId.length > 160 || input.verifierId.length > 160) {
    return blocked(input, "Verifier identity must be present, bounded, and distinct from the worker identity.");
  }
  if (!IMAGE_DIGEST.test(input.workerProfile) || !IMAGE_DIGEST.test(input.verifierProfile)) {
    return blocked(input, "Worker and verifier profiles must both be immutable SHA-256 image digests.");
  }
  if (input.workerProfile === input.verifierProfile) {
    return blocked(input, "Worker and verifier must use distinct immutable runtime images.");
  }
  if (!Array.isArray(input.receipts) || input.receipts.length !== 21) {
    return blocked(input, "Exactly 21 stage receipts are required.");
  }

  const sourceSha256 = digest(input.source);
  if (sourceSha256 !== input.expectedSourceSha256) {
    return { ...blocked(input, "Source bytes do not match the independently recomputed source digest."), sourceSha256 };
  }

  const receipts: EnterpriseStageReceipt[] = [];
  try {
    for (let index = 0; index < input.receipts.length; index++) {
      const raw = input.receipts[index];
      if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
          Object.keys(raw as Record<string, unknown>).some(key => !RECEIPT_KEYS.has(key))) {
        return { ...blocked(input, `Stage ${index + 1} receipt contains an invalid shape or unknown fields.`), sourceSha256 };
      }
      const receipt = validateEnterpriseStageReceipt(raw);
      if (receipt.stageNumber !== index + 1 || receipt.status !== "PASSED" ||
          receipt.sourceSha256 !== sourceSha256) {
        return { ...blocked(input, `Stage ${index + 1} receipt is missing, out of order, non-passing, or bound to another source.`), sourceSha256 };
      }
      receipts.push(receipt);
    }
  } catch (error) {
    return { ...blocked(input, error instanceof Error ? error.message : "A stage receipt failed validation."), sourceSha256 };
  }

  const evidenceBundleSha256 = digest(canonical(receipts));
  if (evidenceBundleSha256 !== input.expectedEvidenceBundleSha256) {
    return { ...blocked(input, "Evidence bundle digest does not match the independently canonicalized receipts."), sourceSha256, evidenceBundleSha256 };
  }
  return {
    state: "INTEGRITY_VALID_REVIEW_REQUIRED",
    sourceSha256,
    evidenceBundleSha256,
    verifiedStages: 21,
    verifierId: input.verifierId,
  };
}

/** Canonical digest helper for the trusted control plane when preparing a bundle manifest. */
export function enterpriseEvidenceBundleSha256(receipts: unknown[]): string {
  if (!Array.isArray(receipts)) throw new TypeError("Receipts must be an array.");
  const validated = receipts.map(validateEnterpriseStageReceipt);
  return digest(canonical(validated));
}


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

type CheckState = "PASSED" | "FAILED" | "NOT_RUN";
type FinancialClaimCheck = { id: string; state: CheckState; expected: number; observed: number };

function findFinancialAssessment(value: unknown, budget = { visited: 0 }): JsonRecord | null {
  if (!record(value) && !Array.isArray(value)) return null;
  if (++budget.visited > 5000) return null;
  if (record(value) && record(value.financialAssessment)) return value.financialAssessment;
  for (const child of (Array.isArray(value) ? value : Object.values(value as JsonRecord))) {
    const found = findFinancialAssessment(child, budget);
    if (found) return found;
  }
  return null;
}

function verifyDeterministicFinancialClaims(bytes: Uint8Array): {
  state: CheckState;
  checks: FinancialClaimCheck[];
  customerInputs: "CUSTOMER_ASSERTED_NOT_INDEPENDENTLY_VERIFIED" | "NOT_PRESENT";
} {
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(bytes).toString("utf8")); }
  catch { return { state: "NOT_RUN", checks: [], customerInputs: "NOT_PRESENT" }; }
  const financial = findFinancialAssessment(parsed);
  if (!financial) return { state: "NOT_RUN", checks: [], customerInputs: "NOT_PRESENT" };
  const customer = financial.customerProvided;
  const commercial = financial.proposedCommercialModel;
  const arithmetic = financial.arithmetic;
  if (!record(customer) || !record(commercial) || !record(arithmetic)) {
    return { state: "FAILED", checks: [], customerInputs: "CUSTOMER_ASSERTED_NOT_INDEPENDENTLY_VERIFIED" };
  }
  const values = [customer.stuckAnnualContractUsd, customer.estimatedInternalDevelopmentCostUsd,
    commercial.upfrontUsd, commercial.monthlyUsd, arithmetic.firstYearTotalUsd,
    arithmetic.firstYearPriceVsInternalBuildEstimateDifferenceUsd, arithmetic.firstYearPriceAsPercentOfAtRiskArr];
  if (values.some(v => typeof v !== "number" || !Number.isFinite(v) || v < 0) ||
      Number(customer.stuckAnnualContractUsd) <= 0) {
    return { state: "FAILED", checks: [], customerInputs: "CUSTOMER_ASSERTED_NOT_INDEPENDENTLY_VERIFIED" };
  }
  const candidates = [
    { id: "FIRST_YEAR_TOTAL_USD", expected: Number(commercial.upfrontUsd) + Number(commercial.monthlyUsd) * 12, observed: Number(arithmetic.firstYearTotalUsd) },
    { id: "PRICE_DIFFERENCE_VS_INTERNAL_ESTIMATE_USD", expected: Number(customer.estimatedInternalDevelopmentCostUsd) - Number(arithmetic.firstYearTotalUsd), observed: Number(arithmetic.firstYearPriceVsInternalBuildEstimateDifferenceUsd) },
    { id: "FIRST_YEAR_PRICE_PERCENT_OF_AT_RISK_ARR", expected: Number(arithmetic.firstYearTotalUsd) / Number(customer.stuckAnnualContractUsd) * 100, observed: Number(arithmetic.firstYearPriceAsPercentOfAtRiskArr) },
  ];
  const checks = candidates.map(c => ({ ...c, state: Math.abs(c.expected - c.observed) < 1e-8 ? "PASSED" as const : "FAILED" as const }));
  return { state: checks.every(c => c.state === "PASSED") ? "PASSED" : "FAILED", checks,
    customerInputs: "CUSTOMER_ASSERTED_NOT_INDEPENDENTLY_VERIFIED" };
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
  deterministic_financial_claims?: ReturnType<typeof verifyDeterministicFinancialClaims>;
  factual_evidence?: ReturnType<typeof assessFactualEvidence>;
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
    engineering_spec_integrity: "NOT_RUN",
    jit_candidate_digest: "NOT_RUN",
    customer_stage4_test: "NOT_RUN",
    evidence_bundle_digest: "NOT_RUN",
    ordered_stage_receipts: "NOT_RUN",
    jit_artifact_execution: "NOT_RUN",
    first_party_engine_evidence: "NOT_RUN",
    independent_customer_evidence: "NOT_RUN",
    deterministic_financial_claims: "NOT_RUN",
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
      typeof input.jit_candidate_base64 !== "string" || input.jit_candidate_base64.length > 256 * 1024 ||
      typeof input.jit_candidate_sha256 !== "string" || !SHA256.test(input.jit_candidate_sha256) ||
      !Number.isSafeInteger(input.jit_candidate_size_bytes) || Number(input.jit_candidate_size_bytes) < 1 || Number(input.jit_candidate_size_bytes) > 192 * 1024 ||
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
  const engineeringSpecValid = verifyEngineeringSpecification(artifactBytes);
  checks.engineering_spec_integrity = engineeringSpecValid ? "PASSED" : "FAILED";
  if (!engineeringSpecValid) {
    return blocked(["ENGINEERING_SPEC_MISSING_OR_INVALID"], {
      job_id: String(bundle.job_id),
      source_sha256: String(bundle.source_sha256),
    });
  }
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
      jit_candidate_sha256: candidateDigest,
      evidence_bundle_sha256: input.evidence_bundle_sha256,
    });
  }
  if (sha256(canonicalEnterpriseVerifierJson(bundle)) !== input.evidence_bundle_sha256) {
    checks.evidence_bundle_digest = "FAILED";
    return blocked(["EVIDENCE_BUNDLE_DIGEST_MISMATCH"]);
  }
  checks.evidence_bundle_digest = "PASSED";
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

  // Stage 6 must contain a tenant-bound receipt for executing the exact generated
  // validator artifact, including both acceptance and missing-field rejection.
  const stage6Evidence = stages[5].customer_evidence;
  const jitArtifactExecutionVerified =
    stage6Evidence.customer_code_executed === false &&
    stage6Evidence.jit_artifact_execution_verified === true &&
    stage6Evidence.jit_artifact_execution_state === "EXECUTED" &&
    typeof stage6Evidence.jit_artifact_sha256 === "string" &&
    SHA256.test(stage6Evidence.jit_artifact_sha256) &&
    typeof stage6Evidence.jit_artifact_problem_id === "string" &&
    /^PRB-[a-f0-9]{24}$/.test(stage6Evidence.jit_artifact_problem_id) &&
    stage6Evidence.jit_artifact_execution_boundary === "IN_PROCESS_RESTRICTED_TEMPLATE_VM" &&
    stage6Evidence.jit_artifact_valid_record_outcome === "PASS" &&
    stage6Evidence.jit_artifact_invalid_record_outcome === "FAIL" &&
    Number.isSafeInteger(stage6Evidence.jit_artifact_required_entity_count) &&
    Number(stage6Evidence.jit_artifact_required_entity_count) >= 1 &&
    Number(stage6Evidence.jit_artifact_required_entity_count) <= 40 &&
    stage6Evidence.jit_artifact_missing_field_rejected === true &&
    Number.isFinite(stage6Evidence.jit_artifact_valid_duration_ms) &&
    Number.isFinite(stage6Evidence.jit_artifact_invalid_duration_ms) &&
    stage6Evidence.production_authorized === false &&
    stage6Evidence.delivery === "BLOCKED";
  checks.jit_artifact_execution = jitArtifactExecutionVerified ? "PASSED" : "FAILED";
  if (!jitArtifactExecutionVerified) {
    return blocked(["JIT_ARTIFACT_EXECUTION_RECEIPT_INVALID"], {
      job_id: String(bundle.job_id),
      source_sha256: String(bundle.source_sha256),
      evidence_bundle_sha256: input.evidence_bundle_sha256,
    });
  }

  // Independently reconstruct the Stage 14 receipt from the persisted first-party
  // stage records. This proves SOLVEX's recorded execution chain, not outside facts.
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

  // Recompute deterministic pricing arithmetic from immutable solution bytes.
  // Customer-provided ARR/cost/timing inputs remain assertions, not external proof.
  const deterministicFinancialClaims = verifyDeterministicFinancialClaims(artifactBytes);
  checks.deterministic_financial_claims = deterministicFinancialClaims.state;

  // External factual-source provenance is a separate optional evidence class.
  // Its absence must not invalidate SOLVEX's own execution receipts. If supplied,
  // it still requires trusted independent publishers and never proves claim truth.
  let factualEvidence: ReturnType<typeof assessFactualEvidence> | undefined;
  if (bundle.factual_evidence !== undefined && bundle.factual_evidence !== null) {
    let factualEvidenceTrust: FactualEvidenceTrust = { issuers: {}, publisher_registry: {} };
    try {
      const configured = process.env.SOLVEX_EVIDENCE_ISSUER_KEYS_JSON;
      if (configured) factualEvidenceTrust = JSON.parse(configured) as FactualEvidenceTrust;
    } catch {
      factualEvidenceTrust = { issuers: {}, publisher_registry: {} };
    }
    factualEvidence = assessFactualEvidence(bundle.factual_evidence, factualEvidenceTrust, {
      tenant_id: String(bundle.tenant_id),
      job_id: String(bundle.job_id),
      source_sha256: String(bundle.source_sha256),
    });
    checks.independent_customer_evidence = factualEvidence.state === "PROVENANCE_VERIFIED_PENDING_CLAIM_REVIEW" ? "PASSED" : "FAILED";
  }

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
      ...(factualEvidence?.blockers ?? []),
      "FACTUAL_CLAIMS_NOT_PROVEN_BY_PROVENANCE_ALONE",
      "PRODUCTION_VERIFIER_SIGNING_CUSTODY_NOT_CONFIGURED",
      "HUMAN_RELEASE_AUTHORIZATION_NOT_GRANTED",
      ...(deterministicFinancialClaims.state === "FAILED" ? ["DETERMINISTIC_FINANCIAL_ARITHMETIC_CHECK_FAILED"] : []),
      ...(deterministicFinancialClaims.state === "NOT_RUN" ? ["NO_SUPPORTED_DETERMINISTIC_FINANCIAL_CLAIMS_FOUND_IN_ARTIFACT"] : []),
    ],
    checks,
    deterministic_financial_claims: deterministicFinancialClaims,
    ...(factualEvidence ? { factual_evidence: factualEvidence } : {}),
  };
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

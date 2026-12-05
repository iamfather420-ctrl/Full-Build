import { createHash } from "node:crypto";
import { validateEnterpriseStageReceipt, type EnterpriseStageReceipt } from "./solution-jobs";

const SHA256 = /^[a-f0-9]{64}$/;
const IMAGE_DIGEST = /^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i;
const RECEIPT_KEYS = new Set(["stageNumber", "status", "durationMs", "sourceSha256", "customerEvidence", "reason"]);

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

type JsonRecord = Record<string, unknown>;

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
  evidence_bundle_sha256?: string;
  blockers: string[];
  checks: Record<string, "PASSED" | "FAILED" | "NOT_RUN">;
  deterministic_financial_claims?: ReturnType<typeof verifyDeterministicFinancialClaims>;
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
    evidence_bundle_digest: "NOT_RUN",
    ordered_stage_receipts: "NOT_RUN",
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
      typeof input.evidence_bundle_sha256 !== "string" ||
      !SHA256.test(input.evidence_bundle_sha256) ||
      typeof verifierId !== "string" || !verifierId.trim()) {
    return blocked(["VERIFIER_INPUT_SHAPE_INVALID"]);
  }
  const bundle = input.bundle;
  const artifact = bundle.artifact;
  const stages = bundle.stages;
  checks.input_shape = "PASSED";
  if (typeof bundle.tenant_id !== "string" || !bundle.tenant_id.trim() ||
      typeof bundle.job_id !== "string" || !bundle.job_id.trim() ||
      typeof bundle.worker_id !== "string" || !bundle.worker_id.trim() ||
      verifierId === bundle.worker_id ||
      !record(artifact) || !Array.isArray(stages) ||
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
  // Recompute deterministic pricing arithmetic from immutable solution bytes.
  // Customer-provided ARR/cost/timing inputs remain assertions, not external proof.
  const deterministicFinancialClaims = verifyDeterministicFinancialClaims(artifactBytes);
  checks.deterministic_financial_claims = deterministicFinancialClaims.state;
  // No independently sourced, provenance-qualified customer evidence is attached.
  checks.independent_customer_evidence = "NOT_RUN";
  return {
    state: "ASSESSMENT_COMPLETE",
    integrity: "VERIFIED",
    factual_verdict: "UNVERIFIED",
    release_authorization: "BLOCKED",
    attestation: "NOT_ISSUED",
    verifier_id: verifierId,
    job_id: String(bundle.job_id),
    source_sha256: String(bundle.source_sha256),
    evidence_bundle_sha256: input.evidence_bundle_sha256,
    blockers: [
      "INDEPENDENT_CUSTOMER_SOURCE_EVIDENCE_NOT_ATTACHED",
      "FACTUAL_CLAIMS_NOT_INDEPENDENTLY_CORROBORATED",
      "PRODUCTION_VERIFIER_SIGNING_CUSTODY_NOT_CONFIGURED",
      "HUMAN_RELEASE_AUTHORIZATION_NOT_GRANTED",
      ...(deterministicFinancialClaims.state === "FAILED" ? ["DETERMINISTIC_FINANCIAL_ARITHMETIC_CHECK_FAILED"] : []),
      ...(deterministicFinancialClaims.state === "NOT_RUN" ? ["NO_SUPPORTED_DETERMINISTIC_FINANCIAL_CLAIMS_FOUND_IN_ARTIFACT"] : []),
    ],
    checks,
    deterministic_financial_claims: deterministicFinancialClaims,
  };
}
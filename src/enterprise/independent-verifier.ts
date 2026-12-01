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

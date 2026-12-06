import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";

export interface FactualEvidenceTrust {
  /** Trusted source-acquisition issuers and their Ed25519 public keys, keyed by issuer then key id. */
  issuers: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Publisher IDs are provisioned out-of-band and mapped to distinct legal organizations and allowed hosts. */
  publisher_registry: Readonly<Record<string, { organization_id: string; allowed_hosts: readonly string[] }>>;
  minimumIndependentPublishers?: number;
  now?: () => number;
  maxEvidenceAgeSeconds?: number;
  clockSkewSeconds?: number;
}

export interface FactualEvidenceAssessment {
  state: "BLOCKED" | "PROVENANCE_VERIFIED_PENDING_CLAIM_REVIEW";
  factual_verdict: "UNVERIFIED";
  release_authorization: "BLOCKED";
  claims: Array<{
    claim_id: string;
    state: "BLOCKED" | "PROVENANCE_VERIFIED_PENDING_CLAIM_REVIEW";
    trusted_independent_publishers: number;
    blockers: string[];
  }>;
  blockers: string[];
}

type Obj = Record<string, unknown>;
const SHA256 = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function isObject(value: unknown): value is Obj {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

function validIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

function verifyReceipt(receipt: unknown, trust: FactualEvidenceTrust, expected: {
  tenant_id: string; job_id: string; claim_id: string; evidence_id: string;
  source_uri: string; publisher: string; publisher_id: string; content_sha256: string; retrieved_at: string;
}): boolean {
  if (!isObject(receipt) || Object.keys(receipt).sort().join(",") !==
      ["issuer", "kid", "signature_base64"].sort().join(",")) return false;
  const issuer = receipt.issuer, kid = receipt.kid, signatureBase64 = receipt.signature_base64;
  if (typeof issuer !== "string" || typeof kid !== "string" ||
      typeof signatureBase64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(signatureBase64)) return false;
  const pem = trust.issuers[issuer]?.[kid];
  if (!pem) return false;
  const payload = Buffer.from(canonical({ ...expected, issuer, kid }), "utf8");
  try {
    const signature = Buffer.from(signatureBase64, "base64");
    return signature.length === 64 && verifySignature(null, payload, createPublicKey(pem), signature);
  } catch {
    return false;
  }
}

/**
 * Verifies provenance receipts for factual evidence. A valid receipt proves that
 * a trusted acquisition service attested to the source locator and content hash;
 * it does not prove that the source's claims are true. Claim truth remains
 * UNVERIFIED until a separate reviewer records a claim-specific determination.
 */
export function assessFactualEvidence(
  input: unknown,
  trust: FactualEvidenceTrust,
  binding: { tenant_id: string; job_id: string; source_sha256: string },
): FactualEvidenceAssessment {
  const blocked = (reason: string): FactualEvidenceAssessment => ({
    state: "BLOCKED", factual_verdict: "UNVERIFIED", release_authorization: "BLOCKED",
    claims: [], blockers: [reason],
  });
  if (!isObject(input) || input.schema !== "solvex.factual-evidence.v1" ||
      typeof input.tenant_id !== "string" || !input.tenant_id.trim() ||
      typeof input.job_id !== "string" || !ID.test(input.job_id) ||
      typeof input.source_sha256 !== "string" || !SHA256.test(input.source_sha256) ||
      !binding || input.tenant_id !== binding.tenant_id || input.job_id !== binding.job_id ||
      input.source_sha256 !== binding.source_sha256 ||
      !Array.isArray(input.claims) || input.claims.length === 0 || input.claims.length > 500 ||
      !trust || !isObject(trust.issuers)) return blocked("FACTUAL_EVIDENCE_ENVELOPE_INVALID");

  const now = Math.floor((trust.now?.() ?? Date.now()) / 1000);
  const maxAge = trust.maxEvidenceAgeSeconds ?? 31_536_000;
  const skew = trust.clockSkewSeconds ?? 300;
  const minimum = trust.minimumIndependentPublishers ?? 2;
  if (!Number.isInteger(maxAge) || maxAge < 1 || !Number.isInteger(skew) || skew < 0 ||
      !Number.isInteger(minimum) || minimum < 2 || minimum > 10) {
    return blocked("FACTUAL_EVIDENCE_TRUST_POLICY_INVALID");
  }

  const evidenceIds = new Set<string>();
  const claimIds = new Set<string>();
  const claimResults: FactualEvidenceAssessment["claims"] = [];
  for (const claim of input.claims) {
    if (!isObject(claim) || typeof claim.claim_id !== "string" || !ID.test(claim.claim_id) ||
        claimIds.has(claim.claim_id) || typeof claim.statement !== "string" ||
        !claim.statement.trim() || claim.statement.length > 4000 ||
        !Array.isArray(claim.evidence) || claim.evidence.length === 0 || claim.evidence.length > 100) {
      return blocked("FACTUAL_CLAIM_OR_EVIDENCE_SHAPE_INVALID");
    }
    claimIds.add(claim.claim_id);
    const publishers = new Set<string>();
    const claimBlockers: string[] = [];
    for (const evidence of claim.evidence) {
      if (!isObject(evidence) || typeof evidence.evidence_id !== "string" ||
          !ID.test(evidence.evidence_id) || evidenceIds.has(evidence.evidence_id) ||
          (evidence.source_class !== "INDEPENDENT" && evidence.source_class !== "CUSTOMER_SUPPLIED") ||
          typeof evidence.publisher !== "string" || !evidence.publisher.trim() ||
          typeof evidence.publisher_id !== "string" || !ID.test(evidence.publisher_id) ||
          typeof evidence.source_uri !== "string" || evidence.source_uri.length > 2048 ||
          typeof evidence.content_sha256 !== "string" || !SHA256.test(evidence.content_sha256) ||
          !validIsoDate(evidence.retrieved_at)) {
        claimBlockers.push("EVIDENCE_RECORD_INVALID");
        continue;
      }
      evidenceIds.add(evidence.evidence_id);
      let url: URL;
      try { url = new URL(evidence.source_uri); } catch { claimBlockers.push("EVIDENCE_SOURCE_URI_INVALID"); continue; }
      if (url.protocol !== "https:" || url.username || url.password) {
        claimBlockers.push("EVIDENCE_SOURCE_URI_MUST_BE_HTTPS");
        continue;
      }
      const retrieved = Math.floor(Date.parse(evidence.retrieved_at) / 1000);
      if (retrieved > now + skew || retrieved < now - maxAge - skew) {
        claimBlockers.push("EVIDENCE_RETRIEVAL_TIME_OUTSIDE_POLICY");
        continue;
      }
      if (evidence.source_class !== "INDEPENDENT") {
        claimBlockers.push("CUSTOMER_SUPPLIED_EVIDENCE_IS_NOT_INDEPENDENT");
        continue;
      }
      const publisher = trust.publisher_registry?.[evidence.publisher_id];
      const hostname = url.hostname.toLowerCase();
      if (!publisher || typeof publisher.organization_id !== "string" ||
          !publisher.organization_id.trim() || !Array.isArray(publisher.allowed_hosts) ||
          !publisher.allowed_hosts.map(host => host.toLowerCase()).includes(hostname)) {
        claimBlockers.push("PUBLISHER_NOT_IN_TRUST_REGISTRY_OR_HOST_NOT_ALLOWED");
        continue;
      }
      const expected = {
        tenant_id: input.tenant_id, job_id: input.job_id, claim_id: claim.claim_id,
        evidence_id: evidence.evidence_id, source_uri: evidence.source_uri,
        publisher: evidence.publisher, publisher_id: evidence.publisher_id,
        content_sha256: evidence.content_sha256, retrieved_at: evidence.retrieved_at,
      };
      if (!verifyReceipt(evidence.acquisition_receipt, trust, expected)) {
        claimBlockers.push("TRUSTED_SOURCE_ACQUISITION_RECEIPT_INVALID");
        continue;
      }
      publishers.add(publisher.organization_id);
    }
    const ready = publishers.size >= minimum && claimBlockers.length === 0;
    if (publishers.size < minimum) claimBlockers.push("INSUFFICIENT_DISTINCT_TRUSTED_INDEPENDENT_PUBLISHERS");
    claimResults.push({
      claim_id: claim.claim_id,
      state: ready ? "PROVENANCE_VERIFIED_PENDING_CLAIM_REVIEW" : "BLOCKED",
      trusted_independent_publishers: publishers.size,
      blockers: [...new Set(claimBlockers)],
    });
  }
  const allReady = claimResults.every(claim => claim.state === "PROVENANCE_VERIFIED_PENDING_CLAIM_REVIEW");
  return {
    state: allReady ? "PROVENANCE_VERIFIED_PENDING_CLAIM_REVIEW" : "BLOCKED",
    factual_verdict: "UNVERIFIED",
    release_authorization: "BLOCKED",
    claims: claimResults,
    blockers: allReady
      ? ["SOURCE_PROVENANCE_VERIFIED_BUT_CLAIM_TRUTH_REQUIRES_SEPARATE_REVIEW", "HUMAN_RELEASE_AUTHORIZATION_NOT_GRANTED"]
      : ["ONE_OR_MORE_FACTUAL_CLAIMS_LACK_REQUIRED_TRUSTED_PROVENANCE"],
  };
}

/** Stable digest of the envelope for binding into the enterprise evidence bundle. */
export function factualEvidenceEnvelopeSha256(value: unknown): string {
  return createHash("sha256").update(canonical(value), "utf8").digest("hex");
}

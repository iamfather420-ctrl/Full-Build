import { createHash } from "node:crypto";

/**
 * Recursive Capability Evolution (RCE).
 *
 * Historical problem solutions may propose reusable engine capabilities.
 * Extraction is tenant-safe and candidate-only. Promotion requires independent
 * proof, regression/security/licensing checks, and a distinct integration
 * authorization. A hash or sandbox smoke test is never treated as proof.
 */

export type CapabilityGate = "PASS" | "FAIL" | "NOT_RUN";
export type CapabilityDisposition =
  | "VERIFICATION_PENDING"
  | "INTEGRATION_ELIGIBLE"
  | "INTEGRATED"
  | "REJECTED";

export interface HistoricalProblemRecord {
  problemId: string;
  tenantId: string;
  problemSha256: string;
  solutionSha256: string;
  capability: {
    name: string;
    description: string;
    reusable: boolean;
    customerSpecific: boolean;
  };
  paradoxExecution: {
    status: "TRACKS_EXECUTED" | "TRACKS_EXECUTED_WITH_ISOLATED_FAILURES" | "NO_CATALOG_TRACK_SELECTED";
    executedParadoxCount: number;
    executedNodeIds: string[];
  };
  evidenceRefs: string[];
}

export interface CapabilityAssessment {
  independentVerification: "VERIFIED" | "UNVERIFIED" | "REJECTED";
  verifierId?: string;
  proofSha256?: string;
  verifiedCandidateSha256?: string;
  regression: CapabilityGate;
  securityReview: CapabilityGate;
  tenantIsolationReview: CapabilityGate;
  dataMinimizationReview: CapabilityGate;
  compatibilityReview: CapabilityGate;
  licenseReview: "AUTHORIZED" | "UNKNOWN" | "RESTRICTED" | "PROHIBITED";
  conflictReview: "CLEAR" | "CONFLICTED" | "NOT_RUN";
  measuredBenefit: "DEMONSTRATED" | "NOT_DEMONSTRATED";
}

export interface CapabilityCandidate {
  schema: "SOLVEX_RECURSIVE_CAPABILITY_CANDIDATE_V1";
  candidateId: string;
  capabilityId: string;
  name: string;
  description: string;
  sourceProblemId: string;
  tenantPartition: string;
  sourceProblemSha256: string;
  sourceSolutionSha256: string;
  evidenceRefs: string[];
  executedParadoxCount: number;
  executedNodeIds: string[];
  disposition: CapabilityDisposition;
  blockers: string[];
  assessment?: CapabilityAssessment;
  contentSha256: string;
}

export interface CapabilityIntegrationAuthorization {
  authorized: true;
  actorId: string;
  authorizationRef: string;
  approvedAt: string;
}

export interface SharedEngineCapability {
  schema: "SOLVEX_SHARED_ENGINE_CAPABILITY_V1";
  capabilityId: string;
  name: string;
  description: string;
  sourceCandidateId: string;
  sourceProblemId: string;
  sourceProblemSha256: string;
  sourceSolutionSha256: string;
  proofSha256: string;
  verifierId: string;
  evidenceRefs: string[];
  integratedAt: string;
  integratedBy: string;
  authorizationRef: string;
  status: "ACTIVE";
}

export interface CapabilityStore {
  getCandidate(candidateId: string): CapabilityCandidate | undefined;
  putCandidate(candidate: CapabilityCandidate): void;
  getCapability(capabilityId: string): SharedEngineCapability | undefined;
  putCapability(capability: SharedEngineCapability): void;
  listCandidates(): CapabilityCandidate[];
  listCapabilities(): SharedEngineCapability[];
}

export class InMemoryCapabilityStore implements CapabilityStore {
  private readonly candidates = new Map<string, CapabilityCandidate>();
  private readonly capabilities = new Map<string, SharedEngineCapability>();
  getCandidate(id: string) { return this.candidates.get(id); }
  putCandidate(value: CapabilityCandidate) { this.candidates.set(value.candidateId, value); }
  getCapability(id: string) { return this.capabilities.get(id); }
  putCapability(value: SharedEngineCapability) { this.capabilities.set(value.capabilityId, value); }
  listCandidates() { return [...this.candidates.values()]; }
  listCapabilities() { return [...this.capabilities.values()]; }
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const validDigest = (value: string) => /^[a-f0-9]{64}$/i.test(value);
const safeText = (value: string, max: number) => value.trim().replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max);

function blockersFor(record: HistoricalProblemRecord): string[] {
  const blockers: string[] = [];
  if (!record.capability.reusable || record.capability.customerSpecific) blockers.push("NOT_REUSABLE_OR_CUSTOMER_SPECIFIC");
  if (record.paradoxExecution.status !== "TRACKS_EXECUTED" || record.paradoxExecution.executedParadoxCount < 1) {
    blockers.push("PARADOX_EXECUTION_NOT_COMPLETE");
  }
  if (record.paradoxExecution.executedNodeIds.length < 1) blockers.push("NO_EXECUTED_NODE_EVIDENCE");
  if (record.evidenceRefs.length < 2) blockers.push("INSUFFICIENT_EVIDENCE_REFERENCES");
  return blockers;
}

/** Extracts a sanitized, tenant-partitioned candidate from a historical receipt. */
export function extractHistoricalCapability(record: HistoricalProblemRecord): CapabilityCandidate {
  if (!/^[A-Za-z0-9:_-]{1,80}$/.test(record.tenantId)) throw new Error("CAPABILITY_SOURCE_TENANT_INVALID");
  if (!/^PRB-[a-f0-9]{24}$/i.test(record.problemId)) throw new Error("CAPABILITY_SOURCE_PROBLEM_ID_INVALID");
  if (!validDigest(record.problemSha256) || !validDigest(record.solutionSha256)) throw new Error("CAPABILITY_SOURCE_DIGEST_INVALID");
  if (!record.capability || typeof record.capability.name !== "string" || typeof record.capability.description !== "string") {
    throw new Error("CAPABILITY_DEFINITION_REQUIRED");
  }
  const name = safeText(record.capability.name, 120);
  const description = safeText(record.capability.description, 1000);
  if (!name || !description) throw new Error("CAPABILITY_DEFINITION_REQUIRED");

  const safeEvidenceRef = /^(?:[a-f0-9]{64}|(?:problem-digest|solution-digest|execution-evidence):[a-f0-9]{64}|tether-event:[A-Za-z0-9:_-]{1,120})$/i;
  const evidenceRefs = [...new Set(record.evidenceRefs.filter((ref) =>
    typeof ref === "string" && safeEvidenceRef.test(ref.trim())
  ).map((ref) => ref.trim()))].sort();
  const normalized = {
    problemId: record.problemId,
    tenantPartition: sha256(record.tenantId),
    problemSha256: record.problemSha256.toLowerCase(),
    solutionSha256: record.solutionSha256.toLowerCase(),
    name,
    description,
    evidenceRefs,
    reusable: record.capability.reusable,
    customerSpecific: record.capability.customerSpecific,
    executionStatus: record.paradoxExecution.status,
    executedParadoxCount: record.paradoxExecution.executedParadoxCount,
    executedNodeIds: [...new Set(record.paradoxExecution.executedNodeIds.filter((id) => /^DN-\d{2}$/.test(id)))].sort(),
  };
  const candidateId = sha256(JSON.stringify(normalized));
  const capabilityId = sha256("SOLVEX_CAPABILITY_V1:" + name.toLowerCase() + ":" + description.toLowerCase());
  const blockers = blockersFor({ ...record, evidenceRefs });
  const candidate: CapabilityCandidate = {
    schema: "SOLVEX_RECURSIVE_CAPABILITY_CANDIDATE_V1",
    candidateId,
    capabilityId,
    name,
    description,
    sourceProblemId: record.problemId,
    tenantPartition: normalized.tenantPartition,
    sourceProblemSha256: normalized.problemSha256,
    sourceSolutionSha256: normalized.solutionSha256,
    evidenceRefs,
    executedParadoxCount: normalized.executedParadoxCount,
    executedNodeIds: normalized.executedNodeIds,
    disposition: blockers.length ? "VERIFICATION_PENDING" : "VERIFICATION_PENDING",
    blockers,
    contentSha256: sha256(JSON.stringify(normalized)),
  };
  return candidate;
}

export function assessCapabilityCandidate(
  candidate: CapabilityCandidate,
  assessment: CapabilityAssessment,
): CapabilityCandidate {
  const blockers = [...candidate.blockers];
  if (assessment.independentVerification !== "VERIFIED") blockers.push("INDEPENDENT_VERIFICATION_NOT_VERIFIED");
  if (!assessment.verifierId?.trim()) blockers.push("INDEPENDENT_VERIFIER_ID_MISSING");
  if (!assessment.proofSha256 || !validDigest(assessment.proofSha256)) blockers.push("INDEPENDENT_PROOF_DIGEST_MISSING");
  if (assessment.verifiedCandidateSha256 !== candidate.contentSha256) blockers.push("VERIFIER_DID_NOT_BIND_EXACT_CANDIDATE");
  if (assessment.regression !== "PASS") blockers.push("REGRESSION_NOT_PASSED");
  if (assessment.securityReview !== "PASS") blockers.push("SECURITY_REVIEW_NOT_PASSED");
  if (assessment.tenantIsolationReview !== "PASS") blockers.push("TENANT_ISOLATION_REVIEW_NOT_PASSED");
  if (assessment.dataMinimizationReview !== "PASS") blockers.push("DATA_MINIMIZATION_REVIEW_NOT_PASSED");
  if (assessment.compatibilityReview !== "PASS") blockers.push("COMPATIBILITY_REVIEW_NOT_PASSED");
  if (assessment.licenseReview !== "AUTHORIZED") blockers.push("LICENSE_NOT_AUTHORIZED");
  if (assessment.conflictReview !== "CLEAR") blockers.push("CONFLICT_REVIEW_NOT_CLEAR");
  if (assessment.measuredBenefit !== "DEMONSTRATED") blockers.push("REUSABLE_BENEFIT_NOT_DEMONSTRATED");
  const uniqueBlockers = [...new Set(blockers)].sort();
  return {
    ...candidate,
    disposition: uniqueBlockers.length === 0 ? "INTEGRATION_ELIGIBLE" : "VERIFICATION_PENDING",
    blockers: uniqueBlockers,
    assessment: { ...assessment },
  };
}

/** Adds a capability to the shared-engine registry only after every gate and a separate authorization. */
export function integrateSharedEngineCapability(
  candidate: CapabilityCandidate,
  authorization: CapabilityIntegrationAuthorization,
  store: CapabilityStore,
  now = new Date().toISOString(),
): SharedEngineCapability {
  if (candidate.disposition !== "INTEGRATION_ELIGIBLE" || candidate.blockers.length > 0 || !candidate.assessment) {
    throw new Error("CAPABILITY_INTEGRATION_REFUSED: candidate is not independently verified and eligible");
  }
  if (authorization.authorized !== true || !authorization.actorId.trim() || !authorization.authorizationRef.trim()
      || !Number.isFinite(Date.parse(authorization.approvedAt))) {
    throw new Error("CAPABILITY_INTEGRATION_REFUSED: explicit integration authorization is invalid");
  }
  const normalizedCandidate = {
    problemId: candidate.sourceProblemId,
    tenantPartition: candidate.tenantPartition,
    problemSha256: candidate.sourceProblemSha256,
    solutionSha256: candidate.sourceSolutionSha256,
    name: candidate.name,
    description: candidate.description,
    evidenceRefs: candidate.evidenceRefs,
    reusable: true,
    customerSpecific: false,
    executionStatus: "TRACKS_EXECUTED",
    executedParadoxCount: candidate.executedParadoxCount,
    executedNodeIds: candidate.executedNodeIds,
  };
  if (sha256(JSON.stringify(normalizedCandidate)) !== candidate.contentSha256 ||
      sha256(JSON.stringify(normalizedCandidate)) !== candidate.candidateId ||
      candidate.capabilityId !== sha256("SOLVEX_CAPABILITY_V1:" + candidate.name.toLowerCase() + ":" + candidate.description.toLowerCase())) {
    throw new Error("CAPABILITY_INTEGRATION_REFUSED: candidate content changed after extraction");
  }
  const assessment = candidate.assessment;
  if (assessment.independentVerification !== "VERIFIED" || !assessment.verifierId || !assessment.proofSha256
      || assessment.regression !== "PASS" || assessment.securityReview !== "PASS"
      || assessment.tenantIsolationReview !== "PASS" || assessment.dataMinimizationReview !== "PASS"
      || assessment.compatibilityReview !== "PASS" || assessment.licenseReview !== "AUTHORIZED"
      || assessment.conflictReview !== "CLEAR" || assessment.measuredBenefit !== "DEMONSTRATED") {
    throw new Error("CAPABILITY_INTEGRATION_REFUSED: promotion gates no longer pass");
  }
  const existing = store.getCapability(candidate.capabilityId);
  if (existing) {
    if (existing.sourceCandidateId === candidate.candidateId) return existing;
    throw new Error("CAPABILITY_INTEGRATION_REFUSED: capability identity already exists from another source");
  }
  const capability: SharedEngineCapability = {
    schema: "SOLVEX_SHARED_ENGINE_CAPABILITY_V1",
    capabilityId: candidate.capabilityId,
    name: candidate.name,
    description: candidate.description,
    sourceCandidateId: candidate.candidateId,
    sourceProblemId: candidate.sourceProblemId,
    sourceProblemSha256: candidate.sourceProblemSha256,
    sourceSolutionSha256: candidate.sourceSolutionSha256,
    proofSha256: assessment.proofSha256,
    verifierId: assessment.verifierId,
    evidenceRefs: [...candidate.evidenceRefs],
    integratedAt: now,
    integratedBy: authorization.actorId,
    authorizationRef: authorization.authorizationRef,
    status: "ACTIVE",
  };
  store.putCapability(capability);
  store.putCandidate({ ...candidate, disposition: "INTEGRATED" });
  return capability;
}

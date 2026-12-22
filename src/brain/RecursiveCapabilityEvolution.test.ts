import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  assessCapabilityCandidate,
  extractHistoricalCapability,
  InMemoryCapabilityStore,
  integrateSharedEngineCapability,
  type CapabilityAssessment,
  type HistoricalProblemRecord,
} from "./RecursiveCapabilityEvolution";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function historicalRecord(overrides: Partial<HistoricalProblemRecord> = {}): HistoricalProblemRecord {
  return {
    problemId: "PRB-1234567890abcdef12345678",
    tenantId: "tenant:historical-a",
    problemSha256: hash("problem"),
    solutionSha256: hash("solution"),
    capability: {
      name: "Adaptive Thermal & Mechanical Stability",
      description: "Reusable monitoring and control capability for equipment stability conditions.",
      reusable: true,
      customerSpecific: false,
    },
    paradoxExecution: {
      status: "TRACKS_EXECUTED",
      executedParadoxCount: 2,
      executedNodeIds: ["DN-20", "DN-24"],
    },
    evidenceRefs: ["problem-digest:" + hash("problem"), "solution-digest:" + hash("solution"), "customer-name=not-to-be-shared"],
    ...overrides,
  };
}

const passingAssessment: CapabilityAssessment = {
  independentVerification: "VERIFIED",
  verifierId: "independent-verifier-01",
  proofSha256: hash("independent proof"),
  verifiedCandidateSha256: "",
  regression: "PASS",
  securityReview: "PASS",
  tenantIsolationReview: "PASS",
  dataMinimizationReview: "PASS",
  compatibilityReview: "PASS",
  licenseReview: "AUTHORIZED",
  conflictReview: "CLEAR",
  measuredBenefit: "DEMONSTRATED",
};

test("historical extraction is sanitized and tenant-partitioned", () => {
  const a = extractHistoricalCapability(historicalRecord());
  const b = extractHistoricalCapability(historicalRecord({ tenantId: "tenant:historical-b" }));
  assert.notEqual(a.tenantPartition, "tenant:historical-a");
  assert.notEqual(a.tenantPartition, b.tenantPartition);
  assert.equal(a.disposition, "VERIFICATION_PENDING");
  assert.equal(a.blockers.length, 0);
  assert.equal(a.evidenceRefs.length, 2);
  assert.equal(JSON.stringify(a).includes("tenant:historical-a"), false);
});

test("historical candidates cannot promote without independent proof and all gates", () => {
  const candidate = extractHistoricalCapability(historicalRecord());
  const store = new InMemoryCapabilityStore();
  assert.throws(() => integrateSharedEngineCapability(candidate, {
    authorized: true, actorId: "engine-owner", authorizationRef: "approval-1", approvedAt: new Date().toISOString(),
  }, store), /not independently verified/);
  const assessed = assessCapabilityCandidate(candidate, {
    ...passingAssessment, independentVerification: "UNVERIFIED",
  });
  assert.equal(assessed.disposition, "VERIFICATION_PENDING");
  assert.ok(assessed.blockers.includes("INDEPENDENT_VERIFICATION_NOT_VERIFIED"));
});

test("verified and authorized candidate integrates into the shared-engine registry", () => {
  const candidate = extractHistoricalCapability(historicalRecord());
  const eligible = assessCapabilityCandidate(candidate, { ...passingAssessment, verifiedCandidateSha256: candidate.contentSha256 });
  assert.equal(eligible.disposition, "INTEGRATION_ELIGIBLE");
  const store = new InMemoryCapabilityStore();
  const capability = integrateSharedEngineCapability(eligible, {
    authorized: true, actorId: "engine-owner", authorizationRef: "approval-verified-001", approvedAt: new Date().toISOString(),
  }, store);
  assert.equal(capability.status, "ACTIVE");
  assert.equal(store.listCapabilities().length, 1);
  assert.equal(store.getCandidate(candidate.candidateId)?.disposition, "INTEGRATED");
  assert.equal(integrateSharedEngineCapability(eligible, {
    authorized: true, actorId: "engine-owner", authorizationRef: "approval-verified-001", approvedAt: new Date().toISOString(),
  }, store).capabilityId, capability.capabilityId);
});

test("zero executed paradoxes, customer-specific solutions, and weak evidence remain blocked", () => {
  const noExecution = extractHistoricalCapability(historicalRecord({
    paradoxExecution: { status: "NO_CATALOG_TRACK_SELECTED", executedParadoxCount: 0, executedNodeIds: [] },
  }));
  assert.ok(noExecution.blockers.includes("PARADOX_EXECUTION_NOT_COMPLETE"));
  assert.ok(noExecution.blockers.includes("NO_EXECUTED_NODE_EVIDENCE"));
  const customerSpecific = extractHistoricalCapability(historicalRecord({
    capability: { name: "One customer patch", description: "A local-only patch.", reusable: false, customerSpecific: true },
  }));
  assert.ok(customerSpecific.blockers.includes("NOT_REUSABLE_OR_CUSTOMER_SPECIFIC"));
  const weakEvidence = extractHistoricalCapability(historicalRecord({ evidenceRefs: ["one-ref"] }));
  assert.ok(weakEvidence.blockers.includes("INSUFFICIENT_EVIDENCE_REFERENCES"));
});

test("integration refuses changed or incomplete gate results and missing authorization", () => {
  const candidate = extractHistoricalCapability(historicalRecord());
  const eligible = assessCapabilityCandidate(candidate, { ...passingAssessment, verifiedCandidateSha256: candidate.contentSha256 });
  const store = new InMemoryCapabilityStore();
  assert.throws(() => integrateSharedEngineCapability(eligible, {
    authorized: true, actorId: "", authorizationRef: "approval-1", approvedAt: new Date().toISOString(),
  }, store), /authorization is invalid/);
  const stale = { ...eligible, assessment: { ...eligible.assessment!, tenantIsolationReview: "FAIL" as const } };
  assert.throws(() => integrateSharedEngineCapability(stale, {
    authorized: true, actorId: "engine-owner", authorizationRef: "approval-1", approvedAt: new Date().toISOString(),
  }, store), /gates no longer pass/);
});

test("a candidate cannot be altered after the independent verifier attests to its exact digest", () => {
  const candidate = extractHistoricalCapability(historicalRecord());
  const eligible = assessCapabilityCandidate(candidate, {
    ...passingAssessment,
    verifiedCandidateSha256: candidate.contentSha256,
  });
  const tampered = { ...eligible, description: "Changed after verification." };
  assert.throws(() => integrateSharedEngineCapability(tampered, {
    authorized: true, actorId: "engine-owner", authorizationRef: "approval-tampered-001", approvedAt: new Date().toISOString(),
  }, new InMemoryCapabilityStore()), /content changed after extraction/);
});

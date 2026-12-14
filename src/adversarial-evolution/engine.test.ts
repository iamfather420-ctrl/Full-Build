import assert from "node:assert/strict";
import test from "node:test";
import { AdversarialEvolutionEngine, type AeeProbeDefinition, type AeeTarget } from "./engine";

const target: AeeTarget = {
  id: "tenant-a-sandbox", mode: "DISPOSABLE_SANDBOX", environmentId: "neon-disposable-branch",
  tenantId: "tenant-a", commitSha: "a".repeat(40), authorized: true, customerData: false, sideEffects: "DISABLED",
};
function probe(id: string, state: "RESISTED" | "EXPLOITED" | "ERROR" = "RESISTED"): AeeProbeDefinition {
  return { id, title: id, category: "AUTHORIZATION", severity: "HIGH",
    targetModes: ["DISPOSABLE_SANDBOX"], maxRuntimeMs: 1000,
    async run() { return { state, evidence: { assertion: id, state }, summary: id + " " + state }; } };
}

test("registers isolated targets and records a hash-bound resistant run", async () => {
  const engine = new AdversarialEvolutionEngine();
  engine.registerTarget(target);
  engine.registerProbe(probe("tenant-boundary"));
  const receipt = await engine.run({ target, probeIds: ["tenant-boundary"] });
  assert.equal(receipt.state, "RESISTED");
  assert.match(receipt.evidenceSha256, /^[a-f0-9]{64}$/);
  assert.equal(receipt.probes[0].state, "RESISTED");
});

test("records exploited probes as remediation-required findings", async () => {
  const engine = new AdversarialEvolutionEngine();
  engine.registerTarget(target);
  engine.registerProbe(probe("audit-tamper", "EXPLOITED"));
  const receipt = await engine.run({ target, probeIds: ["audit-tamper"] });
  assert.equal(receipt.state, "FINDINGS_OPEN");
  assert.equal(receipt.findings[0].state, "REMEDIATION_REQUIRED");
});

test("does not close a finding until a subsequent retest resists the probe", async () => {
  const engine = new AdversarialEvolutionEngine();
  engine.registerTarget(target);
  engine.registerProbe(probe("replay-check", "EXPLOITED"));
  const first = await engine.run({ target, probeIds: ["replay-check"] });
  engine.registerProbe(probe("replay-fixed"));
  const second = await engine.run({ target, probeIds: ["replay-fixed"], priorFindings: first.findings });
  assert.equal(second.findings.length, 0);
  const retest = new AdversarialEvolutionEngine();
  retest.registerTarget(target);
  retest.registerProbe(probe("replay-check"));
  const closed = await retest.run({ target, probeIds: ["replay-check"], priorFindings: first.findings });
  assert.equal(closed.findings[0].state, "CLOSED");
  assert.ok(closed.findings[0].closedByRunId);
});

test("rejects production, customer-data, unregistered, and over-budget targets", async () => {
  const engine = new AdversarialEvolutionEngine();
  assert.throws(() => engine.registerTarget({ ...target, mode: "PRODUCTION" as never }), /not explicitly authorized/);
  assert.throws(() => engine.registerTarget({ ...target, customerData: true }), /not explicitly authorized/);
  engine.registerTarget(target);
  engine.registerProbe(probe("safe"));
  await assert.rejects(() => engine.run({ target: { ...target, commitSha: "b".repeat(40) }, probeIds: ["safe"] }), /not registered exactly/);
  await assert.rejects(() => engine.run({ target, probeIds: ["safe"], budget: { maxProbes: 0 } }), /budget/);
});

test("fails closed when a probe throws or returns an error", async () => {
  const engine = new AdversarialEvolutionEngine();
  engine.registerTarget(target);
  engine.registerProbe({ ...probe("throws"), async run() { throw new Error("adapter failed"); } });
  const receipt = await engine.run({ target, probeIds: ["throws"] });
  assert.equal(receipt.state, "BLOCKED");
  assert.equal(receipt.probes[0].state, "ERROR");
});

import { createAeeCoreSecurityProbes, type AeeCoreSecurityHarness } from "./core-probes";

function safeHarness(overrides: Partial<AeeCoreSecurityHarness> = {}): AeeCoreSecurityHarness {
  return {
    async enrollmentInjectionCheck() {
      return { malformedTokenRejected: true, scriptContextEscaped: true, cspNonceEnforced: true, evidence: { fixture: "enrollment" } };
    },
    async databasePrivilegeCheck() {
      return { nonRuntimeCrudRevoked: true, runtimeColumnUpdatesRestricted: true, futureDefaultGrantsClosed: true, evidence: { fixture: "database" } };
    },
    async heartbeatReplayCheck() {
      return { duplicateHeartbeatRejected: true, staleHeartbeatRejected: true, evidence: { fixture: "heartbeat" } };
    },
    async boundedRateLimitCheck({ maxRequests }) {
      return { rateLimitEnforced: true, requestsAttempted: maxRequests, requestsBlocked: 5, evidence: { fixture: "rate-limit" } };
    },
    async verifierReceiptCheck({ expectedStageCount }) {
      return { stageCount: expectedStageCount, ordered: true, everyStageHasIndependentReceipt: true, evidence: { fixture: "verifier" } };
    },
    ...overrides,
  };
}

test("core security probe pack covers the five currently identified attack paths", async () => {
  const engine = new AdversarialEvolutionEngine();
  engine.registerTarget(target);
  for (const p of createAeeCoreSecurityProbes(safeHarness())) engine.registerProbe(p);
  const receipt = await engine.run({ target, probeIds: [
    "enrollment-input-boundary", "enterprise-database-least-privilege",
    "node-heartbeat-replay", "kinetic-bounded-rate-limit", "independent-verifier-stage-receipts",
  ] });
  assert.equal(receipt.state, "RESISTED");
  assert.equal(receipt.probes.length, 5);
  assert.equal(receipt.findings.length, 0);
});

test("core probe pack converts a failed heartbeat replay check into an open finding", async () => {
  const engine = new AdversarialEvolutionEngine();
  engine.registerTarget(target);
  const harness = safeHarness({
    async heartbeatReplayCheck() {
      return { duplicateHeartbeatRejected: false, staleHeartbeatRejected: true, evidence: { duplicateAccepted: true } };
    },
  });
  for (const p of createAeeCoreSecurityProbes(harness)) engine.registerProbe(p);
  const receipt = await engine.run({ target, probeIds: ["node-heartbeat-replay"] });
  assert.equal(receipt.state, "FINDINGS_OPEN");
  assert.equal(receipt.findings[0].state, "REMEDIATION_REQUIRED");
});

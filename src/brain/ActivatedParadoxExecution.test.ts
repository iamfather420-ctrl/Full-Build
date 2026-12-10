import assert from "node:assert/strict";
import { test } from "node:test";
import { runSourceBackedParadoxExecutions, type SourceBackedTetherEvent } from "./ActivatedParadoxExecution";

const event = (overrides: Partial<SourceBackedTetherEvent> = {}): SourceBackedTetherEvent => ({
  event_id: "evt-001",
  from: "DFRL-P-018",
  to: "DN-45",
  relation: "problem-conditioned deterministic routing",
  ...overrides,
});

test("executes only a router-emitted paradox-to-node Tether event", async () => {
  const calls: string[] = [];
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:source-backed",
    activations: [{ paradoxCode: "DFRL-P-018", events: [event()] }],
    execute: async (nodeId) => {
      calls.push(nodeId);
      return { node_id: nodeId, status: "SUCCESS", executed: true, evidence: { nodeId, result: "completed" } };
    },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_COMPLETE");
  assert.deepEqual(calls, ["DN-45"]);
  assert.deepEqual(receipt.executedParadoxIds, ["DFRL-P-018"]);
  assert.deepEqual(receipt.failedParadoxIds, []);
  assert.equal(receipt.tracks[0].sourceEventIds[0], "evt-001");
  assert.equal(receipt.verification, "NOT_VERIFIED");
  assert.equal(receipt.releaseAuthorization, "BLOCKED");
});

test("zero activated paradoxes fails closed without invoking a node", async () => {
  let calls = 0;
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:zero",
    activations: [],
    execute: async () => { calls += 1; return { node_id: "DN-45", status: "SUCCESS" }; },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(receipt.activatedParadoxIds, []);
  assert.equal(calls, 0);
});

test("an activated paradox with no source-backed Tether event fails closed", async () => {
  let calls = 0;
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:unmapped",
    activations: [{ paradoxCode: "DFRL-P-999", events: [] }],
    execute: async () => { calls += 1; return { node_id: "DN-45", status: "SUCCESS" }; },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(receipt.failedParadoxIds, ["DFRL-P-999"]);
  assert.equal(calls, 0);
});

test("rejects invented DN-20 links and events fired by a different paradox", async () => {
  let calls = 0;
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:invalid-edge",
    activations: [{
      paradoxCode: "DFRL-P-018",
      events: [
        event({ event_id: "fake", from: "DN-20" }),
        event({ event_id: "wrong-source", from: "DFRL-P-019" }),
        event({ event_id: "bad-target", to: "DN-999" }),
      ],
    }],
    execute: async () => { calls += 1; return { node_id: "DN-45", status: "SUCCESS" }; },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(receipt.tracks[0].sourceEventIds.length, 0);
  assert.equal(calls, 0);
});

test("a failed Tether node blocks its activated paradox", async () => {
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:failed-node",
    activations: [{ paradoxCode: "DFRL-P-018", events: [event()] }],
    execute: async (nodeId) => ({ node_id: nodeId, status: "FAIL", executed: false, evidence: { reason: "test failure" } }),
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(receipt.executedParadoxIds, []);
  assert.deepEqual(receipt.failedParadoxIds, ["DFRL-P-018"]);
  assert.deepEqual(receipt.failedNodeIds, ["DN-45"]);
});

test("DN-28 order lifecycle probe is blocked before its persistent write can run", async () => {
  let calls = 0;
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:dn28-safety",
    activations: [{ paradoxCode: "DFRL-P-006", events: [event({ to: "DN-28" })] }],
    execute: async (nodeId) => {
      calls += 1;
      return { node_id: nodeId, status: "SUCCESS", executed: true, evidence: {} };
    },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(calls, 0);
  assert.deepEqual(receipt.executedNodeIds, []);
  assert.deepEqual(receipt.failedNodeIds, ["DN-28"]);
  assert.deepEqual(receipt.blockedNodeIds, ["DN-28"]);
  assert.deepEqual(receipt.failedParadoxIds, ["DFRL-P-006"]);
  assert.equal(receipt.tracks[0].pathExecutionTrace[0].status, "BLOCKED_BY_EXECUTION_POLICY");
  assert.equal(receipt.tracks[0].pathExecutionTrace[0].executionDisposition, "BLOCKED_BY_POLICY");
});

test("persistent, marketplace, and external-provider nodes never reach the generic executor", async () => {
  const attempted: string[] = [];
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:side-effect-deny",
    activations: [{ paradoxCode: "DFRL-P-018", events: [
      event({ event_id: "persist", to: "DN-01" }),
      event({ event_id: "marketplace", to: "DN-28" }),
      event({ event_id: "signer", to: "DN-52" }),
    ] }],
    execute: async (nodeId) => {
      attempted.push(nodeId);
      return { node_id: nodeId, status: "SUCCESS", executed: true, evidence: {} };
    },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(attempted, []);
  assert.deepEqual(receipt.blockedNodeIds, ["DN-01", "DN-28", "DN-52"]);
  assert.equal(receipt.executorCallCount, 0);
});

test("generic FAIL_CLOSED nodes remain blocked and are not promoted to success", async () => {
  const receipt = await runSourceBackedParadoxExecutions({
    tenantId: "tenant:generic-fail-closed",
    activations: [{ paradoxCode: "DFRL-P-018", events: [event()] }],
    execute: async (nodeId) => ({
      node_id: nodeId,
      status: "FAIL_CLOSED",
      executed: true,
      evidence: { reason: "provider or capability unavailable" },
    }),
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(receipt.failedParadoxIds, ["DFRL-P-018"]);
  assert.deepEqual(receipt.failedNodeIds, ["DN-45"]);
});

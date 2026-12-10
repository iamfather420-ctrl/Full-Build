import assert from "node:assert/strict";
import { test } from "node:test";
import { executeActivatedParadoxGate } from "./ActivatedParadoxGate";

test("activated canonical paradox executes only its declared pathway", async () => {
  const calls: string[] = [];
  const receipt = await executeActivatedParadoxGate({
    tenantId: "tenant:gate-test",
    activatedParadoxIds: ["DH-P-001"],
    execute: async (nodeId) => {
      calls.push(nodeId);
      return { node_id: nodeId, status: "SUCCESS", executed: true, evidence: { nodeId } };
    },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_COMPLETE");
  assert.deepEqual(receipt.executedParadoxIds, ["DH-P-001"]);
  assert.deepEqual(receipt.failedParadoxIds, []);
  assert.ok(calls.includes("DN-24"));
  assert.equal(receipt.verification, "NOT_VERIFIED");
  assert.equal(receipt.releaseAuthorization, "BLOCKED");
});

test("zero activated paradoxes fail closed without executing nodes", async () => {
  let calls = 0;
  const receipt = await executeActivatedParadoxGate({
    tenantId: "tenant:zero",
    activatedParadoxIds: [],
    execute: async (nodeId) => {
      calls += 1;
      return { node_id: nodeId, status: "SUCCESS", executed: true };
    },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(receipt.failedParadoxIds, []);
  assert.equal(calls, 0);
});

test("an activated paradox without a declared canonical pathway blocks synthesis", async () => {
  let calls = 0;
  const receipt = await executeActivatedParadoxGate({
    tenantId: "tenant:unmapped",
    activatedParadoxIds: ["DFRL-P-018"],
    execute: async (nodeId) => {
      calls += 1;
      return { node_id: nodeId, status: "SUCCESS", executed: true };
    },
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(receipt.unmappedParadoxIds, ["DFRL-P-018"]);
  assert.deepEqual(receipt.failedParadoxIds, ["DFRL-P-018"]);
  assert.equal(calls, 0);
});

test("a failed canonical node prevents paradox execution from being counted", async () => {
  const receipt = await executeActivatedParadoxGate({
    tenantId: "tenant:failed",
    activatedParadoxIds: ["DH-P-001"],
    execute: async (nodeId) => ({
      node_id: nodeId,
      status: nodeId === "DN-24" ? "FAIL" : "SUCCESS",
      executed: nodeId !== "DN-24",
      evidence: { nodeId },
    }),
  });
  assert.equal(receipt.status, "PARADOX_EXECUTION_FAILED");
  assert.deepEqual(receipt.executedParadoxIds, []);
  assert.deepEqual(receipt.failedParadoxIds, ["DH-P-001"]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { DaisySubsystemExecutors } from "../nodes/DaisySubsystemExecutors";
import { EXECUTABLE_PARADOXES } from "./ParadoxPathway";
import { catalogTopologyManifest, catalogTrackSelection, refuseUnverifiedLearningAdmission, runSelectedParadoxTracks } from "./ParadoxTrackSession";

test("topology manifest keeps 54 nodes and six canonical DH-P-001..006 edges with Curry on DN-23", () => {
  const manifest = catalogTopologyManifest();
  assert.equal(manifest.nodeCount, 54);
  assert.equal(manifest.nodes.length, 54);
  assert.equal(manifest.contractCount, 120);
  assert.equal(manifest.declaredExecutableEdgeCount, 6);
  assert.equal(manifest.synapseCountAssumed, false);
  assert.equal(manifest.sixthPathway.status, "ADMITTED");
  assert.equal(manifest.sixthPathway.observedNode, "DN-23");
  assert.equal(manifest.sixthPathway.observedContract, "DH-P-006");
  assert.deepEqual(manifest.edges.map((edge) => `${edge.from}->${edge.to}`).sort(), [
    "DN-20->DN-21",
    "DN-20->DN-22",
    "DN-20->DN-23",
    "DN-20->DN-23",
    "DN-20->DN-24",
    "DN-20->DN-26",
  ]);
  const resolution = manifest.nodes.find((node) => node.nodeId === "DN-20");
  assert.equal(resolution?.outgoing.length, 6);
  assert.equal(manifest.nodes.filter((node) => node.incoming.length === 0 && node.outgoing.length === 0).length, 48);
  assert.equal(manifest.nodes.every((node) => node.verification === "NOT_VERIFIED_BY_MANIFEST"), true);
});

test("unselected tracks do not call an executor", async () => {
  let calls = 0;
  const receipt = await runSelectedParadoxTracks({
    tenantId: "tenant:none",
    activatedParadoxIds: ["DFRL-P-018"],
    execute: async () => {
      calls += 1;
      return { node_id: "unused", status: "SUCCESS", executed: true, evidence: { ok: true } };
    },
  });
  assert.equal(calls, 0);
  assert.equal(receipt.status, "NO_CATALOG_TRACK_SELECTED");
  assert.equal(receipt.executedNodeIds.length, 0);
  assert.equal(receipt.tracks.every((track) => track.disposition === "NOT_SELECTED"), true);
  assert.equal(receipt.verification, "NOT_VERIFIED");
  assert.equal(receipt.releaseAuthorization, "BLOCKED");
});

test("six selected tracks execute independently and a failed track does not rewrite the others", async () => {
  const calls: string[] = [];
  const receipt = await runSelectedParadoxTracks({
    tenantId: "tenant:tracks",
    activatedParadoxIds: EXECUTABLE_PARADOXES.map((item) => item.paradoxCode),
    execute: async (nodeId) => {
      calls.push(nodeId);
      if (nodeId === "DN-22") return { node_id: nodeId, status: "FAIL", executed: false, evidence: { reason: "isolated" } };
      return { node_id: nodeId, status: "SUCCESS", executed: true, evidence: { nodeId, marker: "track-output" } };
    },
  });
  assert.equal(receipt.status, "TRACKS_EXECUTED_WITH_ISOLATED_FAILURES");
  assert.equal(calls.filter((nodeId) => nodeId === "DN-20").length, 1);
  assert.deepEqual(receipt.executedNodeIds, ["DN-20", "DN-21", "DN-23", "DN-24", "DN-26"]);
  assert.deepEqual(receipt.failedNodeIds, ["DN-22"]);
  const barber = receipt.tracks.find((track) => track.paradoxCode === "DH-P-003");
  const russell = receipt.tracks.find((track) => track.paradoxCode === "DH-P-002");
  assert.equal(barber?.disposition, "FAILED");
  assert.equal(barber?.reachedGoal, false);
  assert.equal(russell?.disposition, "EXECUTED");
  assert.equal(russell?.reachedGoal, true);
  assert.equal(russell?.nodes.every((node) => node.executed), true);
  assert.match(russell?.nodes.find((node) => node.nodeId === "DN-21")?.outputSha256 ?? "", /^[a-f0-9]{64}$/);
  assert.equal(receipt.verification, "NOT_VERIFIED");
});

test("the same selected node is executed again for a different tenant", async () => {
  const calls: string[] = [];
  const execute = async (nodeId: string) => {
    calls.push(nodeId);
    return { node_id: nodeId, status: "SUCCESS", executed: true, evidence: { nodeId } };
  };
  await runSelectedParadoxTracks({ tenantId: "tenant:a", activatedParadoxIds: ["DH-P-002"], execute });
  await runSelectedParadoxTracks({ tenantId: "tenant:b", activatedParadoxIds: ["DH-P-002"], execute });
  assert.equal(calls.filter((nodeId) => nodeId === "DN-21").length, 2);
});

test("unverified contradiction text is not admitted to learning", () => {
  const admission = refuseUnverifiedLearningAdmission("A candidate contradiction without proof.");
  assert.equal(admission.admitted, false);
  assert.equal(admission.trainingEligibility, "INELIGIBLE");
});

test("all six canonical DH pathways run through TetherSession; Burali-Forti remains a separate node verifier", async () => {
  const executors = new DaisySubsystemExecutors();
  const outputs = new Map<string, Awaited<ReturnType<typeof executors.executeNode>>>();
  const receipt = await runSelectedParadoxTracks({
    tenantId: "tenant:real-executors",
    activatedParadoxIds: ["DH-P-001", "DH-P-002", "DH-P-003", "DH-P-004", "DH-P-005", "DH-P-006"],
    execute: async (nodeId) => {
      const result = await executors.executeNode(nodeId);
      outputs.set(nodeId, result);
      return result;
    },
  });
  assert.equal(receipt.executorCallCount, 6);
  assert.equal(receipt.failedNodeIds.length, 0);
  assert.deepEqual(receipt.executedNodeIds, ["DN-20", "DN-21", "DN-22", "DN-23", "DN-24", "DN-26"]);
  const grellingCurry = outputs.get("DN-23");
  assert.equal(grellingCurry?.status, "SUCCESS");
  assert.deepEqual(grellingCurry?.evidence.paradox_ids, ["DH-P-005", "DH-P-006"]);
  assert.equal(grellingCurry?.evidence.grelling_result, "unsat");
  assert.equal(grellingCurry?.evidence.curry_result, "unsat");
  assert.equal(grellingCurry?.evidence.independent_verification, true);
  const buraliForti = await executors.executeNode("DN-25");
  assert.equal(buraliForti?.status, "SUCCESS");
  assert.equal(buraliForti?.evidence.paradox_id, "DH-P-009");
  assert.equal(buraliForti?.evidence.expected_solver_result, "unsat");
  assert.equal(buraliForti?.evidence.solver_result, "unsat");
  assert.match(String(buraliForti?.evidence.certificate_sha256 ?? ""), /^[a-f0-9]{64}$/);
  for (const track of receipt.tracks) {
    assert.equal(track.disposition, "EXECUTED", track.paradoxCode);
    assert.equal(track.reachedGoal, true, track.paradoxCode);
    assert.equal(track.nodes.find((node) => node.nodeId === track.edge.to)?.executed, true);
  }
  const nonCanonical = catalogTrackSelection(["DH-P-009"]);
  assert.equal(nonCanonical.filter((item) => item.disposition === "SELECTED").length, 0);
});

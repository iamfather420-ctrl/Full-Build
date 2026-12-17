import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ingestWithParadoxEater } from "../../artifacts/api-server/src/lib/paradox-eater";
import { runSourceBackedParadoxExecutions } from "./ActivatedParadoxExecution";
import { captureLearningBubbleFromParadoxRun } from "./DaisyLearningBubbleCapture";
import { FileLearningBubbleStore } from "./FileLearningBubbleStore";
import { DaisySubsystemExecutors } from "../nodes/DaisySubsystemExecutors";
import { NodeRegistry } from "../nodes/NodeRegistry";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

test("isolated Daisy follow-through: real Paradox Eater events route through the 54-node brain, only DN-48 executes, and learning remains withheld", async () => {
  const problem = {
    title: "DH-P-001 Russell paradox set membership",
    description: "Test the Russell set membership contradiction and its formal logic implications.",
    category: "formal logic",
  };
  const tenantId = "daisy-isolated-experiment";
  const intake = ingestWithParadoxEater(problem, [], ["DH-P-001"]);
  assert.equal(intake.receipt.paradoxCorpus.considered, 120);
  assert.deepEqual(intake.receipt.paradoxCorpus.composition, { dfrl: 88, dh: 32 });
  assert.equal(intake.receipt.nodeTopology.canonical, 54);
  assert.equal(NodeRegistry.getInstance().getAllNodes().length, 54);
  assert.equal(intake.tetherNetwork.tether_bubble.topology, "RUNTIME_DERIVED_ACTIVATION_EVENTS_NOT_CANONICAL_MANIFEST");

  const events = intake.tetherNetwork.tether_bubble.events as Array<{
    event_id: string; from: string; to: string; relation: string;
  }>;
  assert.ok(events.length > 0, "the router must emit actual tether events");
  assert.notEqual(events.length, 120, "runtime events must not be fabricated as a fixed 120-edge mapping");
  assert.ok(events.every((event) => /^[a-f0-9]{24}$/.test(event.event_id)));
  assert.ok(events.some((event) => event.from === "DH-P-001" && event.to === "DN-48"));

  const grouped = new Map<string, typeof events>();
  for (const event of events) grouped.set(event.from, [...(grouped.get(event.from) ?? []), event]);
  const executorCalls: string[] = [];
  const executors = new DaisySubsystemExecutors();
  const execution = await runSourceBackedParadoxExecutions({
    tenantId,
    activations: [...grouped.entries()].map(([paradoxCode, sourceEvents]) => ({ paradoxCode, events: sourceEvents })),
    execute: async (nodeId) => {
      executorCalls.push(nodeId);
      const result = await executors.executeNode(nodeId);
      return { node_id: result.node_id, status: result.status, executed: result.executed, evidence: result.evidence };
    },
  });

  assert.ok(executorCalls.length >= 1);
  assert.equal(executorCalls.every((nodeId) => nodeId === "DN-48"), true, "unapproved nodes must be denied before executor invocation");
  assert.deepEqual(execution.executedNodeIds, ["DN-48"]);
  assert.ok(execution.failedNodeIds.length > 0, "observed but unauthorized nodes remain explicitly blocked");
  assert.equal(execution.verification, "NOT_VERIFIED");
  assert.equal(execution.releaseAuthorization, "BLOCKED");

  const storageRoot = mkdtempSync(path.join(tmpdir(), "daisy-followthrough-"));
  const solution = {
    status: "EXPERIMENT_FIXTURE_ONLY",
    summary: "A test fixture representing a generated solution candidate; not a verified customer solution.",
    source: "Daisy isolated follow-through test",
  };
  const solutionSha256 = sha256(JSON.stringify(solution));
  const problemId = `PRB-${sha256(JSON.stringify(problem)).slice(0, 24)}`;
  const capture = captureLearningBubbleFromParadoxRun({
    tenantId,
    problemId,
    problem,
    inputSha256: intake.receipt.inputSha256,
    solution,
    solutionSha256,
    tetherNetwork: intake.tetherNetwork,
    paradoxExecution: execution,
    sandboxVerification: { accepted: false },
  }, storageRoot);

  assert.equal(capture.status, "PERSISTED_WITHHELD");
  assert.equal(capture.persisted, true);
  assert.equal(capture.trainingEligibility, "INELIGIBLE");
  assert.equal(capture.nodeCount, 1);
  assert.ok((capture.activatedNodeCount ?? 0) >= 1);
  assert.ok(capture.tetherEventCount > 0);
  assert.equal(capture.daisyReasoningStatus, "BLOCKED", "the production activation gate is read-only and must not be bypassed in this experiment");

  const tenantPartition = sha256(tenantId);
  const bubbles = new FileLearningBubbleStore(path.join(storageRoot, tenantPartition)).list();
  assert.equal(bubbles.length, 1);
  assert.deepEqual(bubbles[0].node_ids, ["DN-48"], "only actually executed nodes belong in node_ids");
  assert.equal(bubbles[0].verification, "UNREVIEWED");
  assert.equal(bubbles[0].license_status, "UNKNOWN");
  assert.equal(bubbles[0].training_eligibility, "INELIGIBLE");
  assert.ok(bubbles[0].paradox_ids.includes("DH-P-001"));
  assert.ok(bubbles[0].tether_ids.length > 0);
  assert.equal(new FileLearningBubbleStore(path.join(storageRoot, sha256("another-tenant"))).list().length, 0);
});

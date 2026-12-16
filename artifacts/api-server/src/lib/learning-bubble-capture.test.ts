import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FileLearningBubbleStore } from "../../../../src/brain/FileLearningBubbleStore";
import { captureLearningBubbleFromParadoxRun } from "./learning-bubble-capture";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

test("real Paradox Eater run is captured with paradox, node, and tether-event links but remains withheld", () => {
  const root = mkdtempSync(path.join(tmpdir(), "daisy-learning-bubble-capture-"));
  const tenantId = "tenant:learning-test";
  const tenantPartition = sha(tenantId);
  try {
    const result = captureLearningBubbleFromParadoxRun({
      tenantId,
      problemId: "PRB-0123456789abcdef01234567",
      problem: { title: "Test paradox", description: "A source-backed test run", category: "test" },
      inputSha256: sha("input"),
      solution: { candidate: "candidate-only" },
      solutionSha256: sha("solution"),
      tetherNetwork: {
        model: "TETHER_BUBBLE_EVENT_DRIVEN_GRAPH_V1",
        status: "ACTIVATION_PROPAGATED",
        corpus: { considered: 120, activated: 1, composition: { dfrl: 88, dh: 32 } },
        paradox_activations: [
          { id: "DFRL-P-001", status: "ACTIVATED" },
          { id: "DH-P-001", status: "DORMANT" },
        ],
        node_activations: [{ id: "DN-24" }, { id: "DN-48" }],
        tether_bubble: {
          topology: "RUNTIME_DERIVED_ACTIVATION_EVENTS_NOT_CANONICAL_MANIFEST",
          event_links: 2,
          events: [
            { event_id: "a".repeat(24), from: "DFRL-P-001", to: "DN-24", relation: "problem-conditioned deterministic routing" },
            { event_id: "b".repeat(24), from: "DFRL-P-001", to: "DN-48", relation: "customer-intake bounded deterministic execution" },
          ],
        },
      },
      paradoxExecution: {
        status: "PARADOX_EXECUTION_COMPLETE",
        executedNodeIds: ["DN-48"],
        tracks: [{
          paradoxCode: "DFRL-P-001",
          pathExecutionTrace: [{ eventId: "b".repeat(24), evidenceSha256: sha("execution"), status: "SUCCESS" }],
        }],
      },
      sandboxVerification: { accepted: true },
    }, root);

    assert.equal(result.status, "PERSISTED_WITHHELD");
    assert.equal(result.persisted, true);
    assert.equal(result.trainingEligibility, "INELIGIBLE");
    assert.equal(result.paradoxCount, 1);
    assert.equal(result.nodeCount, 1);
    assert.equal(result.activatedNodeCount, 2);
    assert.equal(result.tetherEventCount, 2);
    assert.ok(["BLOCKED", "VERIFICATION_PENDING"].includes(result.daisyReasoningStatus ?? ""));

    const bubbles = new FileLearningBubbleStore(path.join(root, tenantPartition)).list();
    assert.equal(bubbles.length, 1);
    const bubble = bubbles[0];
    assert.equal(bubble.verification, "UNREVIEWED");
    assert.equal(bubble.license_status, "UNKNOWN");
    assert.equal(bubble.training_eligibility, "INELIGIBLE");
    assert.deepEqual(bubble.paradox_ids, ["DFRL-P-001"]);
    assert.deepEqual(bubble.node_ids, ["DN-48"]);
    assert.deepEqual(bubble.tether_ids, ["a".repeat(24), "b".repeat(24)]);
    const captured = JSON.parse(bubble.content);
    assert.equal(captured.paradoxCorpus.considered, 120);
    assert.deepEqual(captured.activatedNodeIds, ["DN-24", "DN-48"]);
    assert.deepEqual(captured.executedNodeIds, ["DN-48"]);
    assert.equal(captured.solutionSha256, sha("solution"));
    assert.equal(captured.semantics, "CAPTURED_CANDIDATE_ONLY; ROUTING_AND_SANDBOX_RESULTS_ARE_NOT_INDEPENDENT_PROOF");
    assert.ok(["BLOCKED", "VERIFICATION_PENDING"].includes(captured.daisyReasoning.status));
    if (captured.daisyReasoning.status === "VERIFICATION_PENDING") {
      assert.equal(captured.daisyReasoning.candidate.status, "VERIFICATION_PENDING");
      assert.equal(captured.daisyReasoning.candidate.requires_fresh_verification, true);
      assert.ok(captured.daisyReasoning.candidate.components.every((component: any) => component.verified === false));
    } else {
      assert.equal(captured.daisyReasoning.candidate, null);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Learning Bubble capture fails closed without an absolute persistent storage directory", () => {
  const result = captureLearningBubbleFromParadoxRun({
    tenantId: "tenant:test",
    problemId: "PRB-0123456789abcdef01234567",
    problem: { title: "Test", description: "Test", category: "test" },
    inputSha256: sha("input"),
    solution: {},
    solutionSha256: sha("solution"),
    tetherNetwork: {},
    paradoxExecution: { status: "PARADOX_EXECUTION_FAILED" },
    sandboxVerification: { accepted: false },
  }, "relative/path");
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.persisted, false);
  assert.equal(result.trainingEligibility, "INELIGIBLE");
});

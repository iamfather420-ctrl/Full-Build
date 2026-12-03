import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { runKineticEnterpriseCandidate } from "./kinetic-bridge";
import { validateEnterpriseStageReceipt } from "./solution-jobs";

test("Kinetic bridge attaches the full solution and hashes its exact canonical JSON", async () => {
  const previousUrl = process.env.SOLVEX_KINETIC_URL;
  const previousFetch = globalThis.fetch;
  process.env.SOLVEX_KINETIC_URL = "https://kinetic.example";
  const solution = { solutionKind: "B2B_TEST", recommendation: "Test candidate", evidenceStatus: "NOT_VERIFIED" };
  globalThis.fetch = (async (input, init) => {
    assert.equal(String(input), "https://kinetic.example/kinetic/solve");
    assert.equal(init?.method, "POST");
    return new Response(JSON.stringify({
      success: true,
      status: "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED",
      engine: { status: "LOADED" },
      solution,
      paradoxEater: { schema: "SOLVEX_PARADOX_EATER_INTAKE_V1", status: "INGESTED_AND_ROUTED" },
      tetherNetwork: { paradoxesConsidered: 120, paradoxesActivated: 5, canonicalNodeCount: 54, activatedNodeCount: 13, eventLinks: [{ id: "e1" }] },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const result = await runKineticEnterpriseCandidate({ title: "Supply-chain resilience", description: "Map supplier dependencies.", category: "business" });
    assert.deepEqual(result.solution, solution);
    assert.equal(result.solutionSha256, createHash("sha256").update(JSON.stringify(solution)).digest("hex"));
    assert.equal(result.engineStatus, "LOADED");
    assert.equal(result.paradoxEaterReceipt?.status, "INGESTED_AND_ROUTED");
    assert.equal(result.tetherSummary?.canonicalNodeCount, 54);
    assert.equal(result.tetherSummary?.eventLinkCount, 1);
    assert.doesNotThrow(() => validateEnterpriseStageReceipt({
      stageNumber: 1, status: "PASSED", durationMs: 1, sourceSha256: "a".repeat(64),
      customerEvidence: {
        kinetic_execution: "CANDIDATE_ATTACHED",
        kinetic_engine_status: result.engineStatus,
        kinetic_solution_sha256: result.solutionSha256,
        kinetic_solution: result.solution,
        paradox_eater_receipt: result.paradoxEaterReceipt,
        tether_summary: result.tetherSummary,
        verification_status: "NOT_VERIFIED",
      },
    }));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SOLVEX_KINETIC_URL;
    else process.env.SOLVEX_KINETIC_URL = previousUrl;
  }
});

test("Kinetic bridge fails closed when the endpoint is not configured", async () => {
  const previousUrl = process.env.SOLVEX_KINETIC_URL;
  delete process.env.SOLVEX_KINETIC_URL;
  try {
    await assert.rejects(
      runKineticEnterpriseCandidate({ title: "Problem", description: "Description", category: "business" }),
      /SOLVEX_KINETIC_URL is not configured/,
    );
  } finally {
    if (previousUrl !== undefined) process.env.SOLVEX_KINETIC_URL = previousUrl;
  }
});

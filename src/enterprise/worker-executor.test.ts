import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { ENTERPRISE_PIPELINE_STAGES } from "./solution-jobs";
import { executeEnterprisePipeline, type EnterpriseStageImplementation } from "./worker-executor";

const source = Buffer.from("immutable source fixture");
const sourceSha256 = createHash("sha256").update(source).digest("hex");
const imageDigest = `ghcr.io/solvex/worker@sha256:${"a".repeat(64)}`;

function implementations(handler?: (stage: number) => Promise<unknown> | unknown) {
  return new Map<number, EnterpriseStageImplementation>(
    ENTERPRISE_PIPELINE_STAGES.map((_, index) => {
      const stage = index + 1;
      return [stage, {
        imageDigest,
        implementationId: `stage-${stage}`,
        implementationVersion: "1.0.0",
        execute: async () => handler ? handler(stage) : ({
          stageNumber: stage, status: "PASSED", durationMs: 1,
          sourceSha256, customerEvidence: { executed: true },
        }),
      }];
    }),
  );
}

test("worker refuses to execute an incomplete stage registry", async () => {
  const registry = implementations();
  registry.delete(21);
  const result = await executeEnterprisePipeline({ source, implementations: registry });
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.completedStages, 0);
  assert.match(result.reason ?? "", /All 21/);
});

test("worker requires immutable digest-pinned implementation identities", async () => {
  const registry = implementations();
  registry.set(4, { ...registry.get(4)!, imageDigest: "latest" });
  const result = await executeEnterprisePipeline({ source, implementations: registry });
  assert.equal(result.state, "BLOCKED");
  assert.match(result.reason ?? "", /Stage 4/);
});

test("all 21 stages must return a source-bound receipt before review is possible", async () => {
  const result = await executeEnterprisePipeline({ source, implementations: implementations() });
  assert.equal(result.state, "REVIEW_REQUIRED");
  assert.equal(result.completedStages, 21);
  assert.equal(result.receipts.length, 21);
  assert.ok(result.receipts.every((receipt, index) =>
    receipt.stageNumber === index + 1 && receipt.status === "PASSED" &&
    receipt.sourceSha256 === sourceSha256));
});

test("a blocked stage stops the pipeline and later stages never execute", async () => {
  const calls: number[] = [];
  const result = await executeEnterprisePipeline({
    source,
    implementations: implementations(stage => {
      calls.push(stage);
      return {
        stageNumber: stage, status: stage === 3 ? "BLOCKED" : "PASSED",
        durationMs: 1, sourceSha256, customerEvidence: { executed: true },
        ...(stage === 3 ? { reason: "Required sandbox unavailable." } : {}),
      };
    }),
  });
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.completedStages, 3);
  assert.deepEqual(calls, [1, 2, 3]);
});

test("a forged or mismatched receipt cannot advance the pipeline", async () => {
  const result = await executeEnterprisePipeline({
    source,
    implementations: implementations(stage => ({
      stageNumber: stage, status: "PASSED", durationMs: 1,
      sourceSha256: "b".repeat(64), customerEvidence: {},
    })),
  });
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.completedStages, 1);
  assert.equal(result.receipts[0].status, "BLOCKED");
});

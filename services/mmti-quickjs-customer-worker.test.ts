import assert from "node:assert/strict";
import test from "node:test";
import { processQuickJsCustomerExecutionJob } from "./mmti-quickjs-customer-worker.js";
import type { MmtiQueueJob, NeonMmtiTrackQueue } from "../src/enterprise/NeonMmtiTrackQueue.js";

const basePayload = {
  runtime: "QUICKJS_WASM",
  sessionId: "11111111-1111-4111-8111-111111111111",
  runId: "22222222-2222-4222-8222-222222222222",
  productId: "33333333-3333-4333-8333-333333333333",
  sourceTenantId: "tenant:source-owner-1",
  artifactObjectKey: "tenant-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/jobs/22222222-2222-4222-8222-222222222222/artifacts/solution.js",
  artifactSha256: "a".repeat(64),
  artifactFormat: "quickjs-function-body-v1",
  runtimePolicySha256: "86f56bd7bec525327bf272f9169b3f320ec910d6aa53b7a00bff95bc547ab6ad",
  testInput: { left: 19, right: 23 },
};

function job(payload: Record<string, unknown> = basePayload, tenantId = "guest:44444444-4444-4444-8444-444444444444"): MmtiQueueJob {
  return {
    id: "55555555-5555-4555-8555-555555555555", tenantId, track: "CUSTOMER_EXECUTION",
    jobKey: "run-1", payload, status: "RUNNING", attemptCount: 1, maxAttempts: 4,
  } as MmtiQueueJob;
}

function queueStub() {
  const calls: Record<string, unknown>[] = [];
  const queue = {
    complete: async (identity: unknown, result: unknown) => { calls.push({ type: "complete", identity, result }); return true; },
    fail: async (input: unknown) => { calls.push({ type: "fail", input }); return true; },
  } as unknown as NeonMmtiTrackQueue;
  return { queue, calls };
}

test("runs approved QuickJS artifacts in the internal runtime and persists a bounded receipt", async () => {
  const { queue, calls } = queueStub();
  let fetched = false;
  let executed = false;
  await processQuickJsCustomerExecutionJob(queue, job(), "quickjs-worker-1", {
    getArtifact: async (input) => {
      fetched = true;
      assert.equal(input.tenantId, basePayload.sourceTenantId);
      assert.equal(input.expectedSha256, basePayload.artifactSha256);
      return Buffer.from("return { total: input.left + input.right };");
    },
    execute: async (source, input, limits) => {
      executed = true;
      assert.match(source, /return \{ total/);
      assert.deepEqual(input, basePayload.testInput);
      assert.equal(limits.timeoutMs, 1500);
      return {
        passed: true, result: { total: 42 },
        runtime: "QUICKJS_WASM_NO_HOST_CAPABILITIES_WORKER_THREAD",
        durationMs: 3, memoryLimitBytes: 32 * 1024 * 1024,
      };
    },
  });
  assert.equal(fetched, true);
  assert.equal(executed, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "complete");
  const result = calls[0].result as { httpStatus: number; receipt: Record<string, unknown> };
  assert.equal(result.httpStatus, 200);
  assert.equal(result.receipt.passed, true);
  assert.equal(result.receipt.output, JSON.stringify({ total: 42 }));
  assert.equal(result.receipt.independentVerification, "NOT_PERFORMED");
  assert.equal(result.receipt.releaseAuthorized, false);
});

test("rejects Daisy-system jobs before reading customer artifacts", async () => {
  const { queue, calls } = queueStub();
  let fetched = false;
  await assert.rejects(
    processQuickJsCustomerExecutionJob(queue, job(basePayload, "daisy-system"), "quickjs-worker-1", {
      getArtifact: async () => { fetched = true; return Buffer.from("return 1;"); },
      execute: async () => { throw new Error("must not execute"); },
    }),
    /MMTI_CUSTOMER_TRACK_BOUNDARY_REJECTED/,
  );
  assert.equal(fetched, false);
  assert.equal(calls.length, 0);
});

test("fails closed on a runtime-policy mismatch and does not execute", async () => {
  const { queue, calls } = queueStub();
  let executed = false;
  await processQuickJsCustomerExecutionJob(queue, job({ ...basePayload, runtimePolicySha256: "b".repeat(64) }), "quickjs-worker-1", {
    getArtifact: async () => Buffer.from("return 42;"),
    execute: async () => { executed = true; throw new Error("must not execute"); },
  });
  assert.equal(executed, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "fail");
});

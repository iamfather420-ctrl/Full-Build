import assert from "node:assert/strict";
import test from "node:test";
import { MmtiTrackCoordinator } from "./MmtiTrackCoordinator.ts";

test("MMTI keeps customer execution and Daisy memory in separate queues", () => {
  const mmti = new MmtiTrackCoordinator();
  assert.deepEqual(mmti.enqueue({ track: "CUSTOMER_EXECUTION", tenantId: "tenant-a", jobId: "customer-1" }), { accepted: true });
  assert.deepEqual(mmti.enqueue({ track: "RECURSIVE_MEMORY", tenantId: "daisy-system", jobId: "memory-1" }), { accepted: true });
  const first = mmti.claimNext();
  const second = mmti.claimNext();
  assert.equal(first?.track, "CUSTOMER_EXECUTION");
  assert.equal(second?.track, "RECURSIVE_MEMORY");
  assert.equal(mmti.settle("customer-1"), true);
  assert.equal(mmti.settle("memory-1"), true);
});

test("MMTI rejects customer data from the Daisy system-memory track", () => {
  const mmti = new MmtiTrackCoordinator();
  assert.deepEqual(mmti.enqueue({ track: "RECURSIVE_MEMORY", tenantId: "tenant-a", jobId: "bad-memory-1" }), {
    accepted: false, reason: "MEMORY_TRACK_IS_DAISY_SYSTEM_ONLY",
  });
});

test("MMTI enforces independent concurrency limits and round-robin admission", () => {
  const mmti = new MmtiTrackCoordinator({
    customer: { maxConcurrent: 1, maxQueued: 4, maxCpuPercent: 70, maxMemoryMb: 1024 },
    memory: { maxConcurrent: 1, maxQueued: 4, maxCpuPercent: 25, maxMemoryMb: 512 },
  });
  mmti.enqueue({ track: "CUSTOMER_EXECUTION", tenantId: "tenant-a", jobId: "c1" });
  mmti.enqueue({ track: "CUSTOMER_EXECUTION", tenantId: "tenant-a", jobId: "c2" });
  mmti.enqueue({ track: "RECURSIVE_MEMORY", tenantId: "daisy-system", jobId: "m1" });
  assert.equal(mmti.claimNext()?.jobId, "c1");
  assert.equal(mmti.claimNext()?.jobId, "m1");
  assert.equal(mmti.claimNext(), null);
  assert.deepEqual(mmti.snapshot().map((x) => [x.track, x.queued, x.running]), [
    ["CUSTOMER_EXECUTION", 1, 1], ["RECURSIVE_MEMORY", 0, 1],
  ]);
});

test("MMTI rejects duplicate job IDs across tracks", () => {
  const mmti = new MmtiTrackCoordinator();
  mmti.enqueue({ track: "CUSTOMER_EXECUTION", tenantId: "tenant-a", jobId: "same-id" });
  assert.deepEqual(mmti.enqueue({ track: "RECURSIVE_MEMORY", tenantId: "daisy-system", jobId: "same-id" }), {
    accepted: false, reason: "DUPLICATE_JOB_ID",
  });
});

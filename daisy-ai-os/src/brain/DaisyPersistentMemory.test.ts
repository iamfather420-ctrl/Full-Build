import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { FileLearningBubbleStore } from "../../../src/brain/FileLearningBubbleStore.ts";
import { LearningBubbleRegistry } from "../../../src/brain/LearningBubbleRegistry.ts";
import { DaisyPersistentMemory } from "./DaisyPersistentMemory.ts";
import { NeonDaisyLearningBubbleStore } from "../../../src/brain/NeonDaisyLearningBubbleStore.ts";
import { NeonMmtiTrackQueue } from "../../../src/enterprise/NeonMmtiTrackQueue.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function addMemory(root: string, tenantId: string, content: string) {
  const partition = hash(tenantId);
  const registry = new LearningBubbleRegistry(new FileLearningBubbleStore(path.join(root, partition)));
  registry.create({
    content,
    source: {
      source_id: "source-" + hash(content).slice(0, 12),
      source_type: "DAISY_EXPERIENCE",
      captured_at: new Date().toISOString(),
      source_sha256: hash("source:" + content),
      captured_content_sha256: hash(content),
    },
    evidence_refs: [],
    verification: "UNREVIEWED",
    license_status: "UNKNOWN",
    paradox_ids: [],
    node_ids: [],
    tether_ids: [],
    contradiction_refs: [],
  });
}

test("Daisy recalls matching memories from its own persistent tenant partition", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "daisy-persistent-memory-"));
  addMemory(root, "daisy-system", "The recursive memory stores verified source references and experience bubbles.");
  addMemory(root, "customer-tenant", "Customer memory contains a private billing problem.");
  // Recreate the reader to simulate Daisy restarting while the Docker volume survives.
  const recall = await new DaisyPersistentMemory(root, "daisy-system").recall("recursive memory experience bubbles");
  assert.equal(recall.status, "AVAILABLE");
  assert.equal(recall.count, 1);
  assert.match(recall.memories[0].content, /recursive memory/);
  assert.equal(recall.memories[0].verification, "UNREVIEWED");
  assert.equal(recall.memories[0].trainingEligibility, "INELIGIBLE");
});

test("Daisy fails closed when persistent memory path is not configured", async () => {
  const recall = await new DaisyPersistentMemory("", "daisy-system").recall("remember this");
  assert.equal(recall.status, "NOT_CONFIGURED");
  assert.equal(recall.count, 0);
});

function neonMemoryRecord(tenantId = "daisy-system") {
  const content = "Daisy recursive memory transaction test.";
  return {
    bubbleId: "00000000-0000-4000-8000-000000000001",
    tenantId,
    sourceId: "source-atomic-test",
    sourceType: "DAISY_EXPERIENCE",
    version: 1,
    content,
    contentSha256: hash(content),
    sourceSha256: hash("source:" + content),
    capturedContentSha256: hash(content),
    evidenceRefs: [],
    verification: "UNREVIEWED" as const,
    licenseStatus: "UNKNOWN" as const,
    paradoxIds: [],
    nodeIds: [],
    tetherIds: [],
    capturedAt: new Date().toISOString(),
  };
}

test("Daisy memory and recursive queue admission commit in one database transaction", async () => {
  const calls: string[] = [];
  const client = {
    async query(sql: string) {
      calls.push(sql.trim().split(/\\s+/).slice(0, 3).join(" "));
      if (sql.includes("INSERT INTO solvex_enterprise.daisy_learning_bubbles")) {
        return { rows: [{ version: 1, bubble_id: "00000000-0000-4000-8000-000000000001" }] };
      }
      if (sql.includes("SELECT id FROM solvex_enterprise.mmti_track_jobs")) return { rows: [{ id: "queue-job" }] };
      return { rows: [] };
    },
    release() {},
  };
  const pool = { connect: async () => client };
  const store = new (NeonDaisyLearningBubbleStore as any)(pool, "daisy-system");
  const version = await store.save(neonMemoryRecord(), { enqueueIndexRebuild: true });
  assert.equal(version, 1);
  assert.ok(calls.indexOf("INSERT INTO solvex_enterprise.daisy_learning_bubbles") < calls.indexOf("INSERT INTO solvex_enterprise.mmti_track_jobs"));
  assert.ok(calls.includes("COMMIT"));
  assert.ok(!calls.includes("ROLLBACK"));
});

test("Daisy memory transaction rolls back if durable recursive queue admission fails", async () => {
  const calls: string[] = [];
  const client = {
    async query(sql: string) {
      calls.push(sql.trim().split(/\\s+/).slice(0, 3).join(" "));
      if (sql.includes("INSERT INTO solvex_enterprise.daisy_learning_bubbles")) {
        return { rows: [{ version: 1, bubble_id: "00000000-0000-4000-8000-000000000001" }] };
      }
      if (sql.includes("INSERT INTO solvex_enterprise.mmti_track_jobs")) throw new Error("QUEUE_INSERT_DENIED");
      return { rows: [] };
    },
    release() {},
  };
  const pool = { connect: async () => client };
  const store = new (NeonDaisyLearningBubbleStore as any)(pool, "daisy-system");
  await assert.rejects(() => store.save(neonMemoryRecord(), { enqueueIndexRebuild: true }), /QUEUE_INSERT_DENIED/);
  assert.ok(calls.includes("ROLLBACK"));
  assert.ok(!calls.includes("COMMIT"));
});

test("Daisy customer memory cannot request the recursive system queue", async () => {
  const client = { async query(sql: string) {
    if (sql.includes("INSERT INTO solvex_enterprise.daisy_learning_bubbles")) {
      return { rows: [{ version: 1, bubble_id: "00000000-0000-4000-8000-000000000001" }] };
    }
    return { rows: [{ id: "queue-job" }] };
  }, release() {} };
  const store = new (NeonDaisyLearningBubbleStore as any)({ connect: async () => client }, "customer-tenant");
  await assert.rejects(() => store.save(neonMemoryRecord("customer-tenant"), { enqueueIndexRebuild: true }),
    /DAISY_MEMORY_INDEX_TENANT_REJECTED/);
});


test("MMTAI integration: persisted Daisy bubble is indexed and its durable queue job completes", {
  skip: process.env.SOLVEX_MMTI_INTEGRATION_TEST !== "true",
}, async () => {
  assert.notEqual(process.env.SOLVEX_ENV, "production", "MMTAI integration test must never target production");
  const bubbleId = randomUUID();
  const sourceId = "mmatai-integration-" + randomUUID();
  const content = "MMTAI integration verifies durable Daisy storage, recursive processing, and index completion.";
  const store = await NeonDaisyLearningBubbleStore.fromEnvironment("daisy-system");
  const queue = await NeonMmtiTrackQueue.fromEnvironment();
  try {
    const version = await store.save({
      bubbleId,
      tenantId: "daisy-system",
      sourceId,
      sourceType: "DAISY_EXPERIENCE",
      version: 1,
      content,
      contentSha256: hash(content),
      sourceSha256: hash("source:" + content),
      capturedContentSha256: hash(content),
      evidenceRefs: [],
      verification: "UNREVIEWED",
      licenseStatus: "UNKNOWN",
      paradoxIds: [],
      nodeIds: [],
      tetherIds: [],
      capturedAt: new Date().toISOString(),
    }, { enqueueIndexRebuild: true });
    assert.equal(version, 1);

    const job = await queue.claimNext({
      tenantId: "daisy-system",
      track: "RECURSIVE_MEMORY",
      workerId: "mmatai-integration-test-" + randomUUID(),
      leaseSeconds: 60,
    });
    assert.ok(job, "atomic memory save must create a claimable recursive queue job");
    assert.equal(job.tenantId, "daisy-system");
    assert.equal(job.track, "RECURSIVE_MEMORY");
    assert.equal(job.payload.bubbleId, bubbleId);

    const index = await store.rebuildIndex(bubbleId, version);
    assert.ok(index.indexSha256);
    assert.ok(index.recordCount >= 1);

    const completed = await queue.complete({
      tenantId: "daisy-system",
      track: "RECURSIVE_MEMORY",
      jobId: job.id,
      workerId: job.leaseOwner!,
    }, index);
    assert.equal(completed, true);
    const settled = await queue.get({ tenantId: "daisy-system", track: "RECURSIVE_MEMORY", jobKey: job.jobKey });
    assert.equal(settled?.status, "SUCCEEDED");
    assert.equal(settled?.result?.indexSha256, index.indexSha256);
  } finally {
    await store.close();
  }
});

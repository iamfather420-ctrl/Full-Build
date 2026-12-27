import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { FileLearningBubbleStore } from "../../../src/brain/FileLearningBubbleStore.ts";
import { LearningBubbleRegistry } from "../../../src/brain/LearningBubbleRegistry.ts";
import { DaisyPersistentMemory } from "./DaisyPersistentMemory.ts";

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

test("Daisy recursive index enqueue is restricted to the Daisy system partition", async () => {
  const memory = new DaisyPersistentMemory("", "customer-tenant");
  const result = await memory.enqueueIndexRebuild("00000000-0000-4000-8000-000000000001", 1);
  assert.equal(result, "BLOCKED");
});

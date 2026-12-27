import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { FileLearningBubbleStore } from "../src/brain/FileLearningBubbleStore.js";
import { LearningBubbleRegistry } from "../src/brain/LearningBubbleRegistry.js";
import { buildDaisyMemoryIndex, startDaisyMemoryWorker } from "./mmti-memory-worker.js";
const hash=(v:string)=>createHash("sha256").update(v).digest("hex");
test("Daisy memory index is partition-bound and hash-addressed",()=>{
 const root=mkdtempSync(path.join(tmpdir(),"mmti-memory-index-")), registry=new LearningBubbleRegistry(new FileLearningBubbleStore(root)), content="Daisy recursive memory experience";
 registry.create({content,source:{source_id:"memory-source",source_type:"DAISY_EXPERIENCE",captured_at:new Date().toISOString(),source_sha256:hash("source"),captured_content_sha256:hash(content)},evidence_refs:[],verification:"UNREVIEWED",license_status:"UNKNOWN",paradox_ids:["DH-01"],node_ids:["DN-20"],tether_ids:[],contradiction_refs:[]});
 const index=buildDaisyMemoryIndex(registry.list()); assert.equal(index.tenantPartition,hash("daisy-system")); assert.equal(index.records.length,1); assert.equal(index.records[0].contentSha256,hash(content)); assert.ok(index.records[0].terms.includes("recursive")); assert.throws(()=>buildDaisyMemoryIndex(registry.list(),"customer-tenant"),/TENANT_REJECTED/);
});

test("Daisy recursive memory worker remains disabled unless explicitly opted in", async () => {
 const previous=process.env.DAISY_MMTI_MEMORY_WORKER_ENABLED;
 delete process.env.DAISY_MMTI_MEMORY_WORKER_ENABLED;
 try {
  const worker=await startDaisyMemoryWorker();
  assert.equal(worker.status,"DISABLED");
 } finally {
  if(previous===undefined) delete process.env.DAISY_MMTI_MEMORY_WORKER_ENABLED;
  else process.env.DAISY_MMTI_MEMORY_WORKER_ENABLED=previous;
 }
});

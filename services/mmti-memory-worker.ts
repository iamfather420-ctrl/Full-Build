import { createHash } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FileLearningBubbleStore } from "../src/brain/FileLearningBubbleStore.js";
import { LearningBubbleRegistry } from "../src/brain/LearningBubbleRegistry.js";
import { NeonDaisyLearningBubbleStore } from "../src/brain/NeonDaisyLearningBubbleStore.js";
import { NeonMmtiTrackQueue, type MmtiQueueJob } from "../src/enterprise/NeonMmtiTrackQueue.js";
const TENANT = "daisy-system";
const TRACK = "RECURSIVE_MEMORY" as const;
const workerId = process.env.DAISY_MEMORY_WORKER_ID?.trim() ?? "";
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const terms = (v: string) => [...new Set(v.toLocaleLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].sort();
export function buildDaisyMemoryIndex(bubbles: ReturnType<LearningBubbleRegistry["list"]>, tenantId = TENANT) {
  if (tenantId !== TENANT) throw new Error("DAISY_MEMORY_INDEX_TENANT_REJECTED");
  return { schema: "DAISY_MEMORY_INDEX_V1" as const, tenantPartition: sha256(tenantId), generatedAt: new Date().toISOString(),
    records: bubbles.map(b => ({ bubbleId:b.bubble_id, version:b.version, contentSha256:sha256(b.content),
      terms:terms([b.content,b.source.source_type,...b.paradox_ids,...b.node_ids,...b.tether_ids].join(" ")) }))
      .sort((a,b)=>a.bubbleId.localeCompare(b.bubbleId)) };
}
async function rebuild(job: MmtiQueueJob) {
  if (job.track !== TRACK || job.tenantId !== TENANT) throw new Error("DAISY_MEMORY_QUEUE_PARTITION_REJECTED");
  const p=job.payload;
  if (p.operation!=="REBUILD_MEMORY_INDEX" || typeof p.bubbleId!=="string" ||
      !/^[0-9a-f-]{36}$/i.test(p.bubbleId) || !Number.isInteger(p.version) || Number(p.version)<1) {
    throw new Error("DAISY_MEMORY_QUEUE_PAYLOAD_REJECTED");
  }
  const store=await NeonDaisyLearningBubbleStore.fromEnvironment(TENANT);
  try { return await store.rebuildIndex(p.bubbleId,Number(p.version)); }
  finally { await store.close(); }
}
export async function processDaisyMemoryJob(queue:NeonMmtiTrackQueue,job:MmtiQueueJob,id=workerId) {
  try {
    const result=await rebuild(job);
    if(!await queue.complete({tenantId:TENANT,track:TRACK,jobId:job.id,workerId:id},result)) {
      throw new Error("DAISY_MEMORY_QUEUE_LEASE_LOST");
    }
  } catch(error) {
    const code=(error instanceof Error?error.message:"DAISY_MEMORY_JOB_FAILED")
      .replace(/[^A-Z0-9_:-]/gi,"_").toUpperCase().slice(0,120)||"DAISY_MEMORY_JOB_FAILED";
    await queue.fail({tenantId:TENANT,track:TRACK,jobId:job.id,workerId:id,errorCode:code,retryAfterSeconds:15});
  }
}
export async function startDaisyMemoryWorker() {
  if (process.env.DAISY_MMTI_MEMORY_WORKER_ENABLED !== "true") {
    return { status:"DISABLED" as const, stop:async()=>{} };
  }
  const memoryUrl=process.env.DAISY_MEMORY_DATABASE_URL || process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
  if(!workerId || workerId.length>160 || !process.env.SOLVEX_ENTERPRISE_DATABASE_URL ||
      !memoryUrl || !process.env.DAISY_MEMORY_EXPECTED_DB_HOST ||
      !["production","staging","sandbox","development"].includes(process.env.SOLVEX_ENV ?? "")) {
    throw new Error("DAISY_MEMORY_WORKER_CONFIGURATION_BLOCKED");
  }
  const queue=await NeonMmtiTrackQueue.fromEnvironment();
  let stopping=false, active=false;
  const stop=async()=>{ stopping=true; };
  const run=async()=>{
    if(active) return;
    active=true;
    try {
      while(!stopping) {
        try {
          const job=await queue.claimNext({tenantId:TENANT,track:TRACK,workerId,leaseSeconds:180});
          if(job) await processDaisyMemoryJob(queue,job,workerId);
          else await new Promise(resolve=>setTimeout(resolve,1500));
        } catch(error) {
          process.stderr.write("[Daisy MMTAI] recursive worker cycle blocked: " +
            (error instanceof Error?error.message:"QUEUE_CYCLE_FAILED") + "\\n");
          await new Promise(resolve=>setTimeout(resolve,3000));
        }
      }
    } finally { active=false; }
  };
  process.once("SIGTERM",()=>{ void stop(); });
  process.once("SIGINT",()=>{ void stop(); });
  void run().catch(error=>{
    process.stderr.write("[Daisy MMTAI] worker stopped: " +
      (error instanceof Error?error.message:"WORKER_FAILED") + "\\n");
  });
  return { status:"RUNNING" as const, stop };
}
async function main() {
  const worker=await startDaisyMemoryWorker();
  if(worker.status==="DISABLED") throw new Error("DAISY_MEMORY_WORKER_DISABLED");
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  void main().catch(error=>{
    process.stderr.write((error instanceof Error?error.message:"MMTI_MEMORY_WORKER_FAILED")+"\\n");
    process.exitCode=1;
  });
}

import { createHash } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FileLearningBubbleStore } from "../src/brain/FileLearningBubbleStore.js";
import { LearningBubbleRegistry } from "../src/brain/LearningBubbleRegistry.js";
import { NeonMmtiTrackQueue, type MmtiQueueJob } from "../src/enterprise/NeonMmtiTrackQueue.js";
const TENANT = "daisy-system";
const TRACK = "RECURSIVE_MEMORY" as const;
const root = process.env.DAISY_LEARNING_BUBBLE_DIR ?? "";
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
function rebuild(job: MmtiQueueJob) {
  if (job.track !== TRACK || job.tenantId !== TENANT) throw new Error("DAISY_MEMORY_QUEUE_PARTITION_REJECTED");
  const p=job.payload;
  if (p.operation!=="REBUILD_MEMORY_INDEX" || typeof p.bubbleId!=="string" || !/^[0-9a-f-]{36}$/i.test(p.bubbleId) || !Number.isInteger(p.version) || Number(p.version)<1) throw new Error("DAISY_MEMORY_QUEUE_PAYLOAD_REJECTED");
  if (!root || !path.isAbsolute(root)) throw new Error("DAISY_MEMORY_PERSISTENT_VOLUME_NOT_CONFIGURED");
  const registry=new LearningBubbleRegistry(new FileLearningBubbleStore(path.join(root,sha256(TENANT))));
  const bubble=registry.get(p.bubbleId);
  if (!bubble || bubble.version<Number(p.version) || sha256(bubble.content)!==bubble.content_sha256) throw new Error("DAISY_MEMORY_BUBBLE_NOT_DURABLE_OR_HASH_MISMATCH");
  const index=buildDaisyMemoryIndex(registry.list());
  mkdirSync(root,{recursive:true});
  const target=path.join(root,".daisy-system-memory-index.json"), temporary=target+"."+process.pid+".tmp";
  writeFileSync(temporary,JSON.stringify(index),{mode:0o600}); renameSync(temporary,target);
}
export async function processDaisyMemoryJob(queue:NeonMmtiTrackQueue,job:MmtiQueueJob,id=workerId) {
  try { rebuild(job); if(!await queue.complete({tenantId:TENANT,track:TRACK,jobId:job.id,workerId:id})) throw new Error("DAISY_MEMORY_QUEUE_LEASE_LOST"); }
  catch(error) { const code=(error instanceof Error?error.message:"DAISY_MEMORY_JOB_FAILED").replace(/[^A-Z0-9_:-]/gi,"_").toUpperCase().slice(0,120)||"DAISY_MEMORY_JOB_FAILED"; await queue.fail({tenantId:TENANT,track:TRACK,jobId:job.id,workerId:id,errorCode:code,retryAfterSeconds:15}); }
}
async function main() {
  if(!root||!path.isAbsolute(root)||!workerId||workerId.length>160) throw new Error("DAISY_MEMORY_WORKER_CONFIGURATION_BLOCKED");
  const queue=await NeonMmtiTrackQueue.fromEnvironment(); let stopping=false;
  process.once("SIGTERM",()=>{stopping=true;}); process.once("SIGINT",()=>{stopping=true;});
  while(!stopping) { const job=await queue.claimNext({tenantId:TENANT,track:TRACK,workerId,leaseSeconds:180}); if(job) await processDaisyMemoryJob(queue,job,workerId); else await new Promise(r=>setTimeout(r,1500)); }
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) void main().catch(e=>{process.stderr.write((e instanceof Error?e.message:"MMTI_MEMORY_WORKER_FAILED")+"\n");process.exitCode=1;});

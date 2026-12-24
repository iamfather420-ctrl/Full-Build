import { pathToFileURL } from "node:url";
import { NeonMmtiTrackQueue, type MmtiQueueJob } from "../src/enterprise/NeonMmtiTrackQueue.js";
const TRACK="CUSTOMER_EXECUTION" as const;
const workerId=process.env.SOLVEX_MMTI_CUSTOMER_WORKER_ID?.trim()??"";
const runnerUrl=process.env.SOLVEX_GUEST_RUNNER_URL?.trim()??"";
function payloadOf(job:MmtiQueueJob) {
 const p=job.payload;
 if(typeof p.dispatch!=="string"||p.dispatch.length>16384||typeof p.receiptHmacKey!=="string"||p.receiptHmacKey.length>256||!p.testInput||typeof p.testInput!=="object"||Array.isArray(p.testInput)) throw new Error("MMTI_CUSTOMER_DISPATCH_PAYLOAD_INVALID");
 if(Buffer.byteLength(JSON.stringify(p.testInput),"utf8")>12*1024) throw new Error("MMTI_CUSTOMER_TEST_INPUT_TOO_LARGE");
 return {dispatch:p.dispatch,receiptHmacKey:p.receiptHmacKey,testInput:p.testInput as Record<string,unknown>};
}
export async function processCustomerExecutionJob(queue:NeonMmtiTrackQueue,job:MmtiQueueJob,id=workerId,url=runnerUrl) {
 if(job.track!==TRACK||job.tenantId==="daisy-system") throw new Error("MMTI_CUSTOMER_TRACK_BOUNDARY_REJECTED");
 try {
  const payload=payloadOf(job);
  const base=new URL(url);
  if(base.protocol!=="http:"&&base.protocol!=="https:") throw new Error("MMTI_GUEST_RUNNER_URL_INVALID");
  const response=await fetch(new URL("/execute",base),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(45000)});
  const raw=await response.text();
  if(Buffer.byteLength(raw,"utf8")>64*1024) throw new Error("MMTI_GUEST_RUNNER_RESPONSE_TOO_LARGE");
  let receipt:Record<string,unknown>;
  try { const parsed=JSON.parse(raw); if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)) throw new Error(); receipt=parsed; }
  catch { throw new Error("MMTI_GUEST_RUNNER_RESPONSE_INVALID"); }
  // The dispatcher only transports the runner receipt. The API control plane performs the authoritative binding and signature checks.
  const completed=await queue.complete({tenantId:job.tenantId,track:TRACK,jobId:job.id,workerId:id},{httpStatus:response.status,receipt});
  if(!completed) throw new Error("MMTI_CUSTOMER_QUEUE_LEASE_LOST");
 } catch(error) {
  const code=(error instanceof Error?error.message:"MMTI_CUSTOMER_DISPATCH_FAILED").replace(/[^A-Z0-9_:-]/gi,"_").toUpperCase().slice(0,120)||"MMTI_CUSTOMER_DISPATCH_FAILED";
  await queue.fail({tenantId:job.tenantId,track:TRACK,jobId:job.id,workerId:id,errorCode:code,retryAfterSeconds:10});
 }
}
async function main() {
 if(!workerId||workerId.length>160||!runnerUrl) throw new Error("MMTI_CUSTOMER_WORKER_CONFIGURATION_BLOCKED");
 const queue=await NeonMmtiTrackQueue.fromEnvironment("worker");
 let stopping=false; process.once("SIGTERM",()=>{stopping=true;}); process.once("SIGINT",()=>{stopping=true;});
 while(!stopping) { const job=await queue.claimNextCustomer({workerId,leaseSeconds:90}); if(job) await processCustomerExecutionJob(queue,job,workerId,runnerUrl); else await new Promise(r=>setTimeout(r,750)); }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) void main().catch(e=>{process.stderr.write((e instanceof Error?e.message:"MMTI_CUSTOMER_WORKER_FAILED")+"\n");process.exitCode=1;});

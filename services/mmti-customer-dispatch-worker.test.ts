import assert from "node:assert/strict";
import test from "node:test";
import { processCustomerExecutionJob } from "./mmti-customer-dispatch-worker.js";
import type { MmtiQueueJob } from "../src/enterprise/NeonMmtiTrackQueue.js";
test("customer dispatcher rejects Daisy partition jobs before transport",async()=>{
 const job={id:"id",tenantId:"daisy-system",track:"CUSTOMER_EXECUTION",jobKey:"x",payload:{},result:null,status:"RUNNING",attemptCount:1,maxAttempts:3,leaseOwner:"worker",leaseExpiresAt:null} as MmtiQueueJob;
 let called=false; const queue={complete:async()=>{called=true;return true;},fail:async()=>true} as never;
 await assert.rejects(processCustomerExecutionJob(queue,job,"worker","http://127.0.0.1:10002"),/TRACK_BOUNDARY/);
 assert.equal(called,false);
});

import{describe,it}from"node:test";import assert from"node:assert/strict";import{MmtiQueueUnavailable,NeonMmtiTrackQueue}from"./NeonMmtiTrackQueue.js";
describe("NeonMmtiTrackQueue",()=>{it("fails closed without DB credentials",async()=>{const old=process.env.SOLVEX_ENTERPRISE_DATABASE_URL;delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;try{await assert.rejects(NeonMmtiTrackQueue.fromEnvironment(),MmtiQueueUnavailable);}finally{if(old!==undefined)process.env.SOLVEX_ENTERPRISE_DATABASE_URL=old;}});it("rejects customer jobs in Daisy partition",async()=>{const q=new NeonMmtiTrackQueue((()=>Promise.resolve([]))as never);await assert.rejects(q.enqueue({tenantId:"daisy-system",track:"CUSTOMER_EXECUTION",jobKey:"x",payload:{}}),/Customer execution cannot use/);});it("rejects memory jobs outside Daisy partition",async()=>{const q=new NeonMmtiTrackQueue((()=>Promise.resolve([]))as never);await assert.rejects(q.enqueue({tenantId:"tenant-a",track:"RECURSIVE_MEMORY",jobKey:"x",payload:{}}),/restricted to the Daisy system partition/);});it("bounds payloads and retries",async()=>{const q=new NeonMmtiTrackQueue((()=>Promise.resolve([]))as never);await assert.rejects(q.enqueue({tenantId:"tenant-a",track:"CUSTOMER_EXECUTION",jobKey:"x",payload:{data:"x".repeat(66000)}}),/64 KiB/);await assert.rejects(q.enqueue({tenantId:"tenant-a",track:"CUSTOMER_EXECUTION",jobKey:"y",payload:{},maxAttempts:21}),/maxAttempts/);});});

it("claims customer jobs across tenant partitions through the worker-only claim path",async()=>{
 const calls:any[]=[];
 const row={id:"00000000-0000-4000-8000-000000000001",tenant_id:"guest:tenant-a",track:"CUSTOMER_EXECUTION",job_key:"run-1",payload:{dispatch:"short-lived"},result:null,status:"RUNNING",attempt_count:1,max_attempts:4,lease_owner:"dispatcher",lease_expires_at:new Date().toISOString()};
 const sql:any=(strings:TemplateStringsArray,...values:unknown[])=>{calls.push({query:strings.join("?"),values});return Promise.resolve([]);};
 sql.transaction=async(queries:PromiseLike<unknown>[])=>{await Promise.all(queries);return [[],[row]];};
 const queue=new NeonMmtiTrackQueue(sql);
 const job=await queue.claimNextCustomer({workerId:"dispatcher",leaseSeconds:90});
 assert.equal(job?.tenantId,"guest:tenant-a");
 assert.equal(job?.track,"CUSTOMER_EXECUTION");
 assert.ok(calls[0].values.includes("*"));
 assert.ok(calls[1].values.includes(true));
 assert.ok(calls[1].query.includes("SKIP LOCKED"));
});

it("keeps Docker and internal QuickJS jobs in separate customer claim lanes",async()=>{
 const calls:any[]=[];
 const row={id:"00000000-0000-4000-8000-000000000001",tenant_id:"guest:tenant-a",track:"CUSTOMER_EXECUTION",job_key:"run-quickjs",payload:{runtime:"QUICKJS_WASM"},result:null,status:"RUNNING",attempt_count:1,max_attempts:4,lease_owner:"quickjs",lease_expires_at:new Date().toISOString()};
 const sql:any=(strings:TemplateStringsArray,...values:unknown[])=>{calls.push({query:strings.join("?"),values});return Promise.resolve([]);};
 sql.transaction=async(queries:PromiseLike<unknown>[])=>{await Promise.all(queries);return [[],[row]];};
 const queue=new NeonMmtiTrackQueue(sql);
 const claimed=await queue.claimNextCustomer({workerId:"quickjs",runtime:"QUICKJS_WASM"});
 assert.equal(claimed?.payload.runtime,"QUICKJS_WASM");
 assert.ok(calls[1].values.includes("QUICKJS_WASM"));
 assert.ok(calls[1].query.includes("payload->>'runtime'"));
});

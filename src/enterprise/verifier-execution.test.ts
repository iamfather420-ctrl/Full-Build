import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { enterpriseEvidenceBundleSha256 } from "./independent-verifier";
import { executeIndependentEnterpriseVerification, type EnterpriseVerifierEvidenceBundle } from "./verifier-execution";

const source = Buffer.from("persisted original enterprise source");
const sourceSha = createHash("sha256").update(source).digest("hex");
const workerProfile = `ghcr.io/solvex/worker@sha256:${"a".repeat(64)}`;
const verifierProfile = `ghcr.io/solvex/verifier@sha256:${"b".repeat(64)}`;
const stages = Array.from({length:21},(_,i)=>({
  stage_number:i+1,status:"PASSED",duration_ms:25,source_sha256:sourceSha,
  customer_evidence:{stage:i+1,check:"independent-integrity-fixture",observed:true},
}));
const bundle: EnterpriseVerifierEvidenceBundle = {
  tenant_id:"tenant-A",job_id:"00000000-0000-4000-8000-000000000001",
  worker_id:"worker-A",worker_profile:workerProfile,source_sha256:sourceSha,
  artifact:{object_key:"tenant-a/jobs/job/artifacts/source",artifact_sha256:sourceSha,size_bytes:source.length},
  stages,
};
const store={get:async(input:{tenantId:string;objectKey:string;expectedSha256:string})=>{
  assert.equal(input.tenantId,"tenant-A");
  assert.equal(input.objectKey,bundle.artifact.object_key);
  assert.equal(input.expectedSha256,sourceSha);
  return Buffer.from(source);
}};
const run=(overrides:Partial<Parameters<typeof executeIndependentEnterpriseVerification>[0]>={})=>
  executeIndependentEnterpriseVerification({
    bundle,verifierId:"verifier-A",verifierProfile,artifactStore:store,...overrides,
  });

test("loads tenant-scoped source bytes and independently recomputes source and receipt bundle hashes",async()=>{
  const result=await run();
  assert.equal(result.state,"INTEGRITY_VALID_REVIEW_REQUIRED");
  assert.equal(result.integrity.sourceSha256,sourceSha);
  assert.equal(result.integrity.evidenceBundleSha256,enterpriseEvidenceBundleSha256(stages.map(s=>({
    stageNumber:s.stage_number,status:s.status,durationMs:s.duration_ms,
    sourceSha256:s.source_sha256,customerEvidence:s.customer_evidence,
  }))));
  assert.equal(result.integrity.verifiedStages,21);
});

test("blocks artifact retrieval failures and never treats them as a successful verifier result",async()=>{
  const result=await run({artifactStore:{get:async()=>{throw new Error("cross-tenant or missing object");}}});
  assert.equal(result.state,"BLOCKED");
  assert.match(result.integrity.reason??"",/retrieval/);
});

test("blocks when stored artifact digest or byte length does not match job metadata",async()=>{
  const digestMismatch={...bundle,artifact:{...bundle.artifact,artifact_sha256:"f".repeat(64)}};
  assert.equal((await run({bundle:digestMismatch})).state,"BLOCKED");
  const lengthMismatch={...bundle,artifact:{...bundle.artifact,size_bytes:source.length+1}};
  assert.equal((await run({bundle:lengthMismatch})).state,"BLOCKED");
});

test("blocks worker self-verification and shared worker/verifier image",async()=>{
  assert.equal((await run({verifierId:"worker-A"})).state,"BLOCKED");
  assert.equal((await run({verifierProfile:workerProfile})).state,"BLOCKED");
});

test("blocks missing, reordered, or failed stage evidence",async()=>{
  assert.equal((await run({bundle:{...bundle,stages:stages.slice(0,20)}})).state,"BLOCKED");
  const failed=stages.map(s=>({...s}));failed[3]={...failed[3],status:"BLOCKED"};
  assert.equal((await run({bundle:{...bundle,stages:failed}})).state,"BLOCKED");
  const reordered=stages.map(s=>({...s}));[reordered[0],reordered[1]]=[reordered[1],reordered[0]];
  assert.equal((await run({bundle:{...bundle,stages:reordered}})).state,"BLOCKED");
});

test("recomputes a new evidence digest from persisted records instead of trusting a worker aggregate",async()=>{
  const forged=stages.map(s=>({...s}));
  forged[5]={...forged[5],customer_evidence:{stage:6,observed:false}};
  const result=await run({bundle:{...bundle,stages:forged}});
  assert.equal(result.state,"INTEGRITY_VALID_REVIEW_REQUIRED");
  assert.notEqual(result.integrity.evidenceBundleSha256,enterpriseEvidenceBundleSha256(stages.map(s=>({
    stageNumber:s.stage_number,status:s.status,durationMs:s.duration_ms,
    sourceSha256:s.source_sha256,customerEvidence:s.customer_evidence,
  }))));
});

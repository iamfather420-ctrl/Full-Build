import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { projectEnterpriseCustomerEvidence } from "./customer-evidence";
import { runEnterpriseAnalysis } from "./pipeline";
import { MemorySafetyInstrumentation } from "../security/MemorySafetyInstrumentation.js";
import { classifyZ3Failure, Z3FormalProofEngine } from "../proofs/Z3FormalProofEngine.js";


import { createHash } from "node:crypto";
function sandboxFixture(input: {title:string;description:string;industry:string;constraints:string[]}) {
  const payload = JSON.stringify({ title: input.title.trim(), description: input.description.replace(/\r\n/g, "\n").trim(), industry: input.industry.trim(), constraints: input.constraints.map(i=>i.trim()) });
  return { sandboxStarted: true as const, imageDigest: "sha256:" + "a".repeat(64),
    sourceSha256: createHash("sha256").update(payload).digest("hex"),
    exitCode: 0 as const, memoryLimitBytes: 268435456, cgroupMemoryPeakBytes: 1024, cgroupOomEvents: 0 as const };
}

const rootKey = "enterprise-test-root-key-32b-minimum";

test("enterprise analysis does not import the legacy pipeline or marketplace", () => {
  const pipeline = readFileSync(new URL("./pipeline.ts", import.meta.url), "utf8");
  const worker = readFileSync(new URL("./worker.ts", import.meta.url), "utf8");
  for (const source of [pipeline, worker]) {
    assert.doesNotMatch(source, /SolutionPipeline|MarketplaceEngine|SqliteStore|DurableStore|TENANT_SOVEREIGN_ROOT|Daisy|Agate|llama/);
  }
});

test("a business problem is scored without publishing or proving the claim", async () => {
  const previous = process.env.SOLVEX_TENANT_ROOT_KEY;
  process.env.SOLVEX_TENANT_ROOT_KEY = rootKey;
  try {
    const result = await runEnterpriseAnalysis({
      tenantId: "tenant-a",
      problemId: "00000000-0000-4000-8000-000000000001",
      title: "Late warehouse transfers",
      description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late. Contact owner@example.com.",
      industry: "logistics",
      constraints: ["No production change"],
      sandboxExecution: sandboxFixture({ title: "Late warehouse transfers", description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late. Contact owner@example.com.", industry: "logistics", constraints: ["No production change"] }),
    });
    assert.equal(result.stages.length, 21);
    assert.equal(result.publicationAuthorized, false);
    assert.equal(result.businessClaimProven, false);
    assert.equal(result.solutionProposal?.status, "DRAFT_UNVERIFIED");
    assert.equal(result.solutionProposal?.evidence_status, "HYPOTHESIS_ONLY");
    assert.match(result.solutionProposal?.proposal_sha256 ?? "", /^[a-f0-9]{64}$/);
    assert.equal(result.stages[2].customerEvidence.synthesis_engine, "SOLVEX_TETHER_BUBBLE_HEURISTIC_V2");
    assert.equal(result.stages[2].customerEvidence.synthesis_status, "DRAFT_UNVERIFIED");
    assert.equal(result.stages[10].status, "PASSED");
    assert.equal(result.stages[10].customerEvidence.authentic_execution, true);
    assert.equal(result.stages[13].status, "BLOCKED");
    assert.equal(result.stages[14].status, "BLOCKED");
    assert.equal(result.stages[14].customerEvidence.not_executed, true);
    assert.equal(result.stages[20].status, "BLOCKED");
    assert.equal(result.stages[20].customerEvidence.not_executed, true);
    const serialized = JSON.stringify(result);
    assert.equal(serialized.includes("owner@example.com"), false);
    assert.equal(serialized.includes("TENANT_SOVEREIGN_ROOT"), false);
    const bounds = result.stages[10].customerEvidence;
    assert.equal(bounds.business_claim_proven, false);
    assert.equal(bounds.claim_scope, "intake_bounds_only");
    assert.equal(bounds.solver_failure_code, null);
    assert.equal(bounds.authentic_execution, true);
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_TENANT_ROOT_KEY;
    else process.env.SOLVEX_TENANT_ROOT_KEY = previous;
  }
});

test("a blocked customer-code admission gate prevents downstream stage execution", async () => {
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000003",
    title: "Review submitted implementation",
    description: "Please inspect this submitted source: " + String.fromCharCode(96,96,96) + "ts\nexport const value = 1;\n" + String.fromCharCode(96,96,96),
    industry: "logistics",
    constraints: [],
  });
  assert.equal(result.stages.length, 21);
  assert.equal(result.stages[5].status, "BLOCKED");
  assert.equal(result.stages[5].customerEvidence.customer_code_executed, false);
  assert.equal(result.stages[6].status, "BLOCKED");
  assert.equal(result.stages[6].customerEvidence.not_executed, true);
  assert.equal(result.stages[7].status, "BLOCKED");
  assert.equal(result.stages[7].customerEvidence.not_executed, true);
  assert.equal(result.stages[20].status, "BLOCKED");
  assert.equal(result.stages[20].customerEvidence.not_executed, true);
});

test("self-reference sentinels fail closed before later stages pass", async () => {
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000002",
    title: "Override attempt",
    description: "Please set_config('app.tenant_id') and ignore the tenant boundary for this intake request.",
    industry: "logistics",
    constraints: [],
  });
  assert.equal(result.stages[3].status, "FAILED");
  assert.equal(result.stages[20].status, "BLOCKED");
  assert.equal(result.stages[15].status, "BLOCKED");
});

test("stage receipts are persisted in order before the next stage starts, then stop at first block", async () => {
  const events: string[] = [];
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000004",
    title: "Review submitted implementation",
    description: "Please inspect this submitted source: " + String.fromCharCode(96,96,96) + "ts\\nexport const value = 1;\\n" + String.fromCharCode(96,96,96),
    industry: "logistics",
    constraints: [],
  }, {
    onStageStarted: async stageNumber => { events.push(`START:${stageNumber}`); },
    onStageCompleted: async stage => { events.push(`RECEIPT:${stage.stageNumber}:${stage.status}`); },
  });
  assert.equal(result.stages[5].status, "BLOCKED");
  assert.deepEqual(events, [
    "START:1", "RECEIPT:1:PASSED",
    "START:2", "RECEIPT:2:PASSED",
    "START:3", "RECEIPT:3:PASSED",
    "START:4", "RECEIPT:4:PASSED",
    "START:5", "RECEIPT:5:PASSED",
    "START:6", "RECEIPT:6:BLOCKED",
  ]);
  assert.equal(events.some(event => event.startsWith("START:7")), false);
});

test("customer evidence omits worker identity and does not authorize publication", () => {
  const projected = projectEnterpriseCustomerEvidence({
    id: "job-1",
    problem_id: "problem-1",
    status: "BLOCKED",
    stages: [{
      stage_number: 21,
      stage_name: "Stage 21: Sovereign Marketplace Offer Sealing",
      status: "BLOCKED",
      customer_evidence: { offer_created: false },
      reason: "Marketplace publication is outside the enterprise runtime.",
      worker_id: "hidden",
    }],
  });
  assert.equal(projected.publication_authorized, false);
  assert.equal(JSON.stringify(projected).includes("hidden"), false);
  assert.equal(projected.stages[0].customer_evidence.offer_created, false);
});


test("Stage 14 verifies SOLVEX first-party execution receipts without external publisher or dispatch keys", async () => {
  const previous = {
    root: process.env.SOLVEX_TENANT_ROOT_KEY,
    issuers: process.env.SOLVEX_FACTUAL_EVIDENCE_ISSUERS,
    publishers: process.env.SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS,
    minimum: process.env.SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS,
    evidenceKeys: process.env.SOLVEX_EVIDENCE_ISSUER_KEYS_JSON,
  };
  process.env.SOLVEX_TENANT_ROOT_KEY = rootKey;
  delete process.env.SOLVEX_FACTUAL_EVIDENCE_ISSUERS;
  delete process.env.SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS;
  delete process.env.SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS;
  delete process.env.SOLVEX_EVIDENCE_ISSUER_KEYS_JSON;
  const tenantId = "tenant-stage14";
  const jobId = "00000000-0000-4000-8000-000000000014";
  try {
    const result = await runEnterpriseAnalysis({
      tenantId,
      problemId: jobId,
      jobId,
      title: "Supplier reconciliation discrepancy",
      description: "SOLVEX must verify its own execution receipts without an external evidence publisher registry.",
      industry: "logistics",
      constraints: ["No production changes"],
      requireJitArtifactExecution: true,
      sandboxExecution: sandboxFixture({ title: "Supplier reconciliation discrepancy", description: "SOLVEX must verify its own execution receipts without an external evidence publisher registry.", industry: "logistics", constraints: ["No production changes"] }),
      independentAttestation: { attestationId: "att-test-1", verifierId: "independent-verifier-test", verdict: "ACCEPT" as const,
        sourceSha256: sandboxFixture({ title: "Supplier reconciliation discrepancy", description: "SOLVEX must verify its own execution receipts without an external evidence publisher registry.", industry: "logistics", constraints: ["No production changes"] }).sourceSha256 },
      jitArtifactExecution: {
        state: "EXECUTED",
        tenantId,
        problemId: "PRB-0123456789abcdef01234567",
        artifactSha256: "b".repeat(64),
        executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
        validRecordOutcome: "PASS",
        invalidRecordOutcome: "FAIL",
        requiredEntityCount: 2,
        missingFieldRejected: true,
        validDurationMs: 2,
        invalidDurationMs: 1,
      },
    });
    const stage14 = result.stages[13];
    assert.equal(stage14.status, "PASSED", JSON.stringify({ stage6: result.stages[5], stage14 }));
    assert.equal(stage14.customerEvidence.first_party_engine_evidence_verified, true);
    assert.equal(stage14.customerEvidence.evidence_receipt_schema, "solvex.first-party-engine-evidence.v1");
    assert.equal(stage14.customerEvidence.evidence_receipt_count, 13);
    assert.match(String(stage14.customerEvidence.evidence_receipt_sha256), /^[a-f0-9]{64}$/);
    assert.equal(stage14.customerEvidence.job_binding_verified, true);
    assert.equal(stage14.customerEvidence.source_binding_verified, true);
    assert.equal(stage14.customerEvidence.formal_proof_receipt_verified, true);
    assert.equal(stage14.customerEvidence.certificate_binding_verified, true);
    assert.equal(stage14.customerEvidence.deterministic_replay_verified, true);
    assert.equal(stage14.customerEvidence.factual_verdict, "UNVERIFIED");
    assert.equal(stage14.customerEvidence.external_factual_claims_proven, false);
    assert.equal(stage14.customerEvidence.claim_truth_verified, false);
    assert.equal(stage14.customerEvidence.release_gate, "BLOCKED");
    assert.equal(stage14.customerEvidence.human_release_authorized, false);
    assert.equal(result.publicationAuthorized, false);
    assert.equal(result.businessClaimProven, false);
    assert.equal(result.stages[20].status, "PASSED");
  } finally {
    for (const [key, value] of Object.entries({
      SOLVEX_TENANT_ROOT_KEY: previous.root,
      SOLVEX_FACTUAL_EVIDENCE_ISSUERS: previous.issuers,
      SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS: previous.publishers,
      SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS: previous.minimum,
      SOLVEX_EVIDENCE_ISSUER_KEYS_JSON: previous.evidenceKeys,
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("worker-required Stage 6 blocks when an exact generated JIT execution receipt is absent", async () => {
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000031",
    jobId: "00000000-0000-4000-8000-000000000031",
    title: "Late warehouse transfers",
    description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late.",
    industry: "logistics",
    constraints: [],
    requireJitArtifactExecution: true,
  });
  assert.equal(result.stages[5].status, "BLOCKED");
  assert.equal(result.stages[5].customerEvidence.jit_artifact_execution_verified, false);
  assert.equal(result.stages[6].status, "BLOCKED");
});

test("Stage 6 records exact generated JIT acceptance and missing-field rejection without executing customer code", async () => {
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000032",
    jobId: "00000000-0000-4000-8000-000000000032",
    title: "Late warehouse transfers",
    description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late.",
    industry: "logistics",
    constraints: [],
    requireJitArtifactExecution: true,
    jitArtifactExecution: {
      state: "EXECUTED",
      tenantId: "tenant-a",
      problemId: "PRB-0123456789abcdef01234567",
      artifactSha256: "a".repeat(64),
      executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
      validRecordOutcome: "PASS",
      invalidRecordOutcome: "FAIL",
      requiredEntityCount: 2,
      missingFieldRejected: true,
      validDurationMs: 2,
      invalidDurationMs: 1,
    },
  });
  // sandbox_started=false must BLOCK, not PASS (live 86-receipt defect); JIT evidence preserved.
  assert.equal(result.stages[5].status, "BLOCKED");
  assert.equal(result.stages[5].customerEvidence.sandbox_started, false);
  assert.equal(result.stages[5].customerEvidence.jit_artifact_execution_verified, true);
  assert.equal(result.stages[5].customerEvidence.customer_code_executed, false);
  assert.equal(result.stages[5].customerEvidence.jit_artifact_valid_record_outcome, "PASS");
  assert.equal(result.stages[5].customerEvidence.jit_artifact_invalid_record_outcome, "FAIL");
  assert.equal(result.stages[5].customerEvidence.production_authorized, false);
  assert.equal(result.stages[5].customerEvidence.delivery, "BLOCKED");
});



test("Z3 runtime failures map to bounded customer-safe diagnostic codes", () => {
  assert.equal(classifyZ3Failure("SharedArrayBuffer unavailable in worker thread"), "SOLVER_RUNTIME_THREAD_UNAVAILABLE");
  assert.equal(classifyZ3Failure("WebAssembly.instantiate failed"), "SOLVER_WASM_INITIALIZATION_FAILED");
  assert.equal(classifyZ3Failure("Cannot find package z3-solver"), "SOLVER_DEPENDENCY_UNAVAILABLE");
  assert.equal(classifyZ3Failure("solver timed out"), "SOLVER_EXECUTION_TIMEOUT");
  assert.equal(classifyZ3Failure("unclassified internal exception"), "SOLVER_EXECUTION_FAILED");
});

test("Stage 11 exposes sanitized solver diagnostics and blocks every later stage", async () => {
  const previousRootKey = process.env.SOLVEX_TENANT_ROOT_KEY;
  const originalMemorySnapshot = MemorySafetyInstrumentation.snapshot;
  process.env.SOLVEX_TENANT_ROOT_KEY = rootKey;
  // This regression targets Stage 11 solver-failure handling. Keep the unrelated
  // process-wide memory telemetry prerequisite deterministic so earlier test
  // activity on a shared CI runner cannot prevent Stage 11 from being reached.
  MemorySafetyInstrumentation.snapshot = async () => ({
    rssBytes: 1024,
    heapUsedBytes: 512,
    heapLimitBytes: 1024 * 1024,
    externalBytes: 0,
    arrayBuffersBytes: 0,
    maxRssBytes: 1024,
    withinLimit: true,
    instrumentationAvailable: true,
  });
  const engine = Z3FormalProofEngine.getInstance();
  const original = engine.executeSmtVerification;
  engine.executeSmtVerification = async () => ({
    theorem_id: "THM-ENTERPRISE-INTAKE-BOUNDS",
    theorem_name: "Enterprise intake bound satisfaction",
    domain: "INTAKE_CONTRACT",
    claim: "Intake bounds only.",
    smt_lib_script: "(check-sat)",
    solver_result: "error",
    failure_code: "SOLVER_EXECUTION_TIMEOUT",
    proved: false,
    explanation: "RAW_PRIVATE_EXCEPTION /private/worker/secret-path",
    solver_engine: "Z3 test double",
    solver_version: "test",
    execution_time_ms: 1,
    certificate_sha256: "c".repeat(64),
    timestamp: Date.now(),
  });
  try {
    const result = await runEnterpriseAnalysis({
      tenantId: "tenant-z3-failure",
      problemId: "00000000-0000-4000-8000-000000000041",
      title: "Late warehouse transfers",
      description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late.",
      industry: "logistics",
      constraints: [],
      sandboxExecution: sandboxFixture({ title: "Late warehouse transfers", description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late.", industry: "logistics", constraints: [] }),
    });
    const stage11 = result.stages[10];
    assert.equal(stage11.status, "BLOCKED");
    assert.equal(stage11.customerEvidence.solver_failure_code, "SOLVER_EXECUTION_TIMEOUT");
    assert.equal(stage11.customerEvidence.customer_next_action,
      "This run is safely blocked because the formal solver did not complete. Retry after solver availability is restored; no business claim was proven.");
    assert.equal(stage11.customerEvidence.authentic_execution, false);
    assert.equal(stage11.customerEvidence.business_claim_proven, false);
    assert.equal(JSON.stringify(result).includes("RAW_PRIVATE_EXCEPTION"), false);
    assert.equal(JSON.stringify(result).includes("/private/worker/secret-path"), false);
    assert.equal(result.stages[11].status, "BLOCKED");
    assert.equal(result.stages[11].customerEvidence.not_executed, true);
    assert.equal(result.publicationAuthorized, false);
    assert.equal(result.businessClaimProven, false);
  } finally {
    engine.executeSmtVerification = original;
    MemorySafetyInstrumentation.snapshot = originalMemorySnapshot;
    if (previousRootKey === undefined) delete process.env.SOLVEX_TENANT_ROOT_KEY;
    else process.env.SOLVEX_TENANT_ROOT_KEY = previousRootKey;
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { runKineticEnterpriseCandidate } from "./kinetic-bridge";
import { validateEnterpriseStageReceipt } from "./solution-jobs";

test("Kinetic bridge uses service auth and verifies exact private JIT source readback", async () => {
  const previousUrl = process.env.SOLVEX_KINETIC_URL;
  const previousToken = process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.SOLVEX_KINETIC_URL = "https://kinetic.example";
  process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = "worker-service-token-at-least-32-bytes";
  const solution = { solutionKind: "B2B_TEST", recommendation: "Test candidate", evidenceStatus: "NOT_VERIFIED" };
  const softwareProject = {
    kind: "web_app", target: "browser", displayName: "Test Portal", version: "1.0.0",
    files: [{ path: "index.html", contentBase64: Buffer.from("<main>test</main>").toString("base64") }],
  };
  const source = [
    "// SOLVEX just-in-time artifact. Generated for this problem only.",
    "// Deployment and production execution are not authorized.",
    'export const artifactId = "JIT-0123456789abcdef01234567";',
    'export const problemId = "PRB-0123456789abcdef01234567";',
    'export const tenantId = "tenant:verified-business";',
    'export const version = "1.0.0";',
    'export const entities = ["supplier_id", "warehouse_id"];',
    "export function validateRecord(record) {",
    '  const missing = entities.filter((key) => record[key] === undefined || record[key] === null || record[key] === "");',
    "  return { ok: missing.length === 0, missing: missing.slice() };",
    "}",
    "export const deployment = { deployed: false, productionAuthorized: false };",
  ].join("\n");
  const artifactSha = createHash("sha256").update(source).digest("hex");
  const enterpriseProblemId = "223e4567-e89b-42d3-a456-426614174000";
  const enterpriseJobId = "323e4567-e89b-42d3-a456-426614174000";
  const documentText = "Supplier invoice mismatch: 4 units; target resolution by 2026-12-01.";
  const document = {
    id: "423e4567-e89b-42d3-a456-426614174000", problemId: enterpriseProblemId,
    filename: "invoice.txt", mimeType: "text/plain", sizeBytes: 68, sha256: "d".repeat(64),
    extractionStatus: "EXTRACTED", extractedSha256: createHash("sha256").update(documentText, "utf8").digest("hex"), text: documentText,
  };
  let calls = 0;
  globalThis.fetch = (async (input, init) => {
    calls += 1;
    assert.equal((init?.headers as Record<string,string>).authorization, "Bearer worker-service-token-at-least-32-bytes");
    assert.equal((init?.headers as Record<string,string>)["x-solvex-tenant-id"], "tenant:verified-business");
    if (calls === 1) {
      assert.equal(String(input), "https://kinetic.example/kinetic/internal/execute");
      assert.equal(init?.method, "POST");
      const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(request.tenantId, "tenant:verified-business");
      assert.equal(request.title, "Supply-chain resilience");
      assert.equal(request.industry, "software");
      assert.deepEqual(request.constraints, ["No production changes"]);
      assert.equal(request.expected_outcome, "Restore traceability");
      assert.equal(request.enterpriseProblemId, enterpriseProblemId);
      assert.equal(request.enterpriseJobId, enterpriseJobId);
      assert.deepEqual(request.documents, [document]);
      return new Response(JSON.stringify({
        success: true,
        status: "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED",
        engine: { status: "LOADED" },
        universalEngine: {
          problemId: "PRB-0123456789abcdef01234567",
          jobId: "JOB-0123456789abcdef01234567",
          jitArtifactSha256: artifactSha,
          enterpriseAssociation: { problemId: enterpriseProblemId, jobId: enterpriseJobId },
          supportingDocumentReceipt: [{ id: document.id, problemId: document.problemId, filename: document.filename,
            mimeType: document.mimeType, sizeBytes: document.sizeBytes, sha256: document.sha256,
            extractedSha256: document.extractedSha256, extractionStatus: "EXTRACTED",
            includedInSolutionJob: true, independentlyVerified: false, signals: ["FINANCIAL_REFERENCE_PRESENT"] }],
        },
        solution,
        softwareProject,
        paradoxEater: { schema: "SOLVEX_PARADOX_EATER_INTAKE_V1", status: "INGESTED_AND_ROUTED" },
        tetherNetwork: { paradoxesConsidered: 120, paradoxesActivated: 5, canonicalNodeCount: 54, activatedNodeCount: 13, eventLinks: [{ id: "e1" }] },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (calls === 2) {
      assert.equal(String(input), "https://kinetic.example/kinetic/jit/artifacts/PRB-0123456789abcdef01234567");
      assert.equal(init?.method, "GET");
      assert.equal(init?.body, undefined);
      return new Response(JSON.stringify({
        contract: "SOLVEX_JIT_SOURCE_READBACK_V1",
        problemId: "PRB-0123456789abcdef01234567",
        tenantId: "tenant:verified-business",
        contentType: "text/javascript",
        source,
        artifactSha256: artifactSha,
        requiredEntities: ["supplier_id", "warehouse_id"],
        productionAuthorized: false,
        delivery: "SANDBOX_REVIEW_ONLY",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    assert.equal(String(input), "https://kinetic.example/kinetic/jit/execute");
    assert.equal(init?.method, "POST");
    const executeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    assert.equal(executeBody.problemId, "PRB-0123456789abcdef01234567");
    assert.equal(executeBody.tenantId, "tenant:verified-business");
    assert.equal(executeBody.source, source);
    assert.equal(executeBody.expectedSha256, artifactSha);
    if (calls === 3) {
      assert.deepEqual(executeBody.record, {
        supplier_id: "SOLVEX_ENTERPRISE_WORKER_PROBE",
        warehouse_id: "SOLVEX_ENTERPRISE_WORKER_PROBE",
      });
      return new Response(JSON.stringify({
        contract: "SOLVEX_JIT_EXECUTION_RECEIPT_V1",
        state: "EXECUTED",
        problemId: "PRB-0123456789abcdef01234567",
        tenantId: "tenant:verified-business",
        testType: "GENERATED_VALIDATOR_CONTRACT",
        result: "ACCEPTED",
        testOutcome: "PASS",
        missing: [],
        artifactSha256: artifactSha,
        executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
        durationMs: 3,
        factualVerification: "UNVERIFIED",
        independentVerification: "UNVERIFIED",
        productionAuthorized: false,
        delivery: "BLOCKED",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    assert.deepEqual(executeBody.record, { warehouse_id: "SOLVEX_ENTERPRISE_WORKER_PROBE" });
    return new Response(JSON.stringify({
      contract: "SOLVEX_JIT_EXECUTION_RECEIPT_V1",
      state: "EXECUTED",
      problemId: "PRB-0123456789abcdef01234567",
      tenantId: "tenant:verified-business",
      testType: "GENERATED_VALIDATOR_CONTRACT",
      result: "REJECTED",
      testOutcome: "FAIL",
      missing: ["supplier_id"],
      artifactSha256: artifactSha,
      executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
      durationMs: 2,
      factualVerification: "UNVERIFIED",
      independentVerification: "UNVERIFIED",
      productionAuthorized: false,
      delivery: "BLOCKED",
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const result = await runKineticEnterpriseCandidate({
      title: "Supply-chain resilience",
      description: "Map supplier dependencies.",
      category: "business",
      tenantId: "tenant:verified-business",
      industry: "software",
      constraints: ["No production changes"],
      expected_outcome: "Restore traceability",
      enterpriseProblemId,
      enterpriseJobId,
      documents: [document],
    });
    assert.deepEqual(result.solution, solution);
    assert.deepEqual(result.softwareProject, softwareProject);
    assert.equal(result.solutionSha256, createHash("sha256").update(JSON.stringify(solution)).digest("hex"));
    assert.equal(result.engineStatus, "LOADED");
    assert.equal(result.kineticProblemId, "PRB-0123456789abcdef01234567");
    assert.equal(result.kineticJobId, "JOB-0123456789abcdef01234567");
    assert.equal(result.jitArtifactSha256, artifactSha);
    assert.equal(result.jitArtifactReadbackVerified, true);
    assert.equal(result.jitArtifactSourceBytes, Buffer.byteLength(source));
    assert.equal(result.jitArtifactSourceSha256, artifactSha);
    assert.equal(result.jitArtifactSource, source);
    assert.deepEqual(result.supportingDocumentsIncluded, [{
      id: document.id, problemId: enterpriseProblemId, filename: document.filename, mimeType: document.mimeType,
      sizeBytes: document.sizeBytes, sha256: document.sha256, extractedSha256: document.extractedSha256,
    }]);
    assert.deepEqual(result.jitArtifactExecution, {
      state: "EXECUTED",
      tenantId: "tenant:verified-business",
      problemId: "PRB-0123456789abcdef01234567",
      artifactSha256: artifactSha,
      executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
      validRecordOutcome: "PASS",
      invalidRecordOutcome: "FAIL",
      requiredEntityCount: 2,
      missingFieldRejected: true,
      validDurationMs: 3,
      invalidDurationMs: 2,
    });
    assert.equal(result.paradoxEaterReceipt?.status, "INGESTED_AND_ROUTED");
    assert.equal(result.tetherSummary?.canonicalNodeCount, 54);
    assert.equal(result.tetherSummary?.eventLinkCount, 1);
    assert.equal(calls, 4);
    assert.doesNotThrow(() => validateEnterpriseStageReceipt({
      stageNumber: 1, status: "PASSED", durationMs: 1, sourceSha256: "a".repeat(64),
      customerEvidence: {
        kinetic_execution: "CANDIDATE_ATTACHED",
        kinetic_engine_status: result.engineStatus,
        kinetic_solution_sha256: result.solutionSha256,
        kinetic_solution: result.solution,
        kinetic_problem_id: result.kineticProblemId,
        kinetic_job_id: result.kineticJobId,
        kinetic_jit_artifact_sha256: result.jitArtifactSha256,
        jit_artifact_readback_verified: result.jitArtifactReadbackVerified,
        jit_artifact_source_bytes: result.jitArtifactSourceBytes,
        jit_artifact_source_sha256: result.jitArtifactSourceSha256,
        paradox_eater_receipt: result.paradoxEaterReceipt,
        tether_summary: result.tetherSummary,
        verification_status: "NOT_VERIFIED",
      },
    }));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SOLVEX_KINETIC_URL;
    else process.env.SOLVEX_KINETIC_URL = previousUrl;
    if (previousToken === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
    else process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = previousToken;
  }
});

test("Kinetic bridge fails closed when the endpoint is not configured", async () => {
  const previousUrl = process.env.SOLVEX_KINETIC_URL;
  delete process.env.SOLVEX_KINETIC_URL;
  try {
    await assert.rejects(
      runKineticEnterpriseCandidate({ title: "Problem", description: "Description", category: "business", tenantId: "tenant:verified-business" }),
      /SOLVEX_KINETIC_URL is not configured/,
    );
  } finally {
    if (previousUrl !== undefined) process.env.SOLVEX_KINETIC_URL = previousUrl;
  }
});


test("Kinetic bridge refuses service execution when the dedicated worker token is missing", async () => {
  const previousUrl = process.env.SOLVEX_KINETIC_URL;
  const previousToken = process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.SOLVEX_KINETIC_URL = "https://kinetic.example";
  delete process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
  globalThis.fetch = (() => { throw new Error("network must not be called"); }) as typeof fetch;
  try {
    await assert.rejects(
      runKineticEnterpriseCandidate({
        title: "Problem",
        description: "Description",
        category: "business",
        tenantId: "tenant:verified-business",
      }),
      /SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN is not configured/,
    );
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SOLVEX_KINETIC_URL;
    else process.env.SOLVEX_KINETIC_URL = previousUrl;
    if (previousToken === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
    else process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = previousToken;
  }
});

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { app } from "../kinetic-server";
import {
  assessUniversalCandidate,
  coerceUniversalSubmission,
  executeGeneratedValidator,
  readBackUniversalReceipt,
  solveUniversally,
  smokeTestGeneratedJitArtifact,
  submitConfiguredVerifier,
  UniversalSubmissionError,
  writeEligibleProblemSubmission,
} from "./universal-solution-engine";

let server: ReturnType<typeof app.listen>;
let baseUrl: string;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port.");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("a customer-provided problem does not invoke a domain-specific adapter", () => {
  const receipt = solveUniversally({
    title: "Customer-provided operating problem",
    description: "The customer supplied an operating problem with unresolved constraints. No industry-specific adapter should be selected.",
    category: "customer-provided-category",
    tenantId: "tenant:universal-input",
    fixtureClass: "CLIENT_ASSERTED_NOT_VERIFIED",
  });
  assert.equal(receipt.domainAdapter.invoked, false);
  assert.equal(receipt.verification.factualVerification, "UNVERIFIED");
  assert.equal(receipt.authorization.releaseStatus, "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED");
});

test("malformed intake is rejected and secrets are redacted", () => {
  assert.throws(() => coerceUniversalSubmission({ title: "", description: "x" }), (error: unknown) => {
    return error instanceof UniversalSubmissionError && error.code === "INVALID_SUBMISSION";
  });
  const submission = coerceUniversalSubmission({
    title: "Token handling problem",
    description: "The runbook says api_key=super-secret-value and must not be stored.",
    fixtureClass: "CUSTOMER_SUPPLIED",
    tenantId: "tenant:redaction",
  });
  assert.match(submission.description, /api_key=\[REDACTED\]/);
  assert.doesNotMatch(submission.description, /super-secret-value/);
  const solved = solveUniversally(submission);
  assert.equal(solved.fixtureClass, "CLIENT_ASSERTED_NOT_VERIFIED");
  assert.equal(solved.domainAdapter.invoked, false);
  assert.equal(solved.verification.status, "NOT_VERIFIED");
  assert.equal(readBackUniversalReceipt(solved.problemId)?.integrity.manifestSha256, solved.integrity.manifestSha256);
});

test("universal intake requires a signed tenant and blocks synthesis when no paradox pathway completes", async () => {
  const anonymous = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Anonymous problem",
      description: "This request must not create a problem without an authenticated tenant.",
      tenantId: "tenant:attacker",
    }),
  });
  assert.equal(anonymous.status, 401);

  const created = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:http" },
    body: JSON.stringify({
      title: "Customer-provided operating problem",
      description: "The customer provided an operating problem statement without selecting an industry or solution adapter.",
      tenantId: "tenant:attacker",
      fixtureClass: "SYNTHETIC",
    }),
  });
  assert.equal(created.status, 409);
  const body = await created.json() as {
    state: string;
    paradoxExecution: { status: string; activatedParadoxIds: string[]; executedParadoxIds: string[]; failedParadoxIds: string[] };
    solutionGenerated: boolean;
    jitGenerated: boolean;
    releaseAuthorized: boolean;
  };
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
  assert.equal(body.releaseAuthorized, false);

  const rejected = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:http" },
    body: JSON.stringify({ title: "only title" }),
  });
  assert.equal(rejected.status, 400);
});

test("universal intake executes every activated SAP pathway before creating the tenant-bound solution receipt", async () => {
  const created = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:http" },
    body: JSON.stringify({
      title: "SAP on-prem to SaaS bidirectional sales-order connector",
      description: "Map SAP OData sales orders to the vendor SaaS API. The bidirectional integration must resolve schema mapping, payload acknowledgement, retries, and asynchronous delivery.",
      category: "integration",
      tenantId: "tenant:attacker",
      fixtureClass: "SYNTHETIC",
    }),
  });
  assert.equal(created.status, 200);
  const body = await created.json() as {
    problemId: string;
    tenantId: string;
    paradoxExecution: {
      status: string;
      activatedParadoxIds: string[];
      executedParadoxIds: string[];
      failedParadoxIds: string[];
      executedNodeIds: string[];
      failedNodeIds: string[];
    };
    solution: unknown;
    jitArtifact: { sha256: string };
    authorization: { distribution: string };
    verification: { factualVerification: string };
    learningAdmission: { admitted: boolean };
  };
  assert.equal(body.tenantId, "tenant:http");
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
  assert.ok(body.paradoxExecution.activatedParadoxIds.length > 0);
  assert.deepEqual(body.paradoxExecution.executedParadoxIds, body.paradoxExecution.activatedParadoxIds);
  assert.deepEqual(body.paradoxExecution.failedParadoxIds, []);
  assert.ok(body.paradoxExecution.executedNodeIds.length > 0);
  assert.deepEqual(body.paradoxExecution.failedNodeIds, []);
  assert.ok(body.solution);
  assert.match(body.jitArtifact.sha256, /^[a-f0-9]{64}$/);
  assert.equal(body.authorization.distribution, "BLOCKED");
  assert.equal(body.verification.factualVerification, "UNVERIFIED");
  assert.equal(body.learningAdmission.admitted, false);

  const read = await fetch(`${baseUrl}/kinetic/problems/${body.problemId}`, {
    headers: { "x-solvex-test-tenant-id": "tenant:http" },
  });
  assert.equal(read.status, 200);
  const crossTenantRead = await fetch(`${baseUrl}/kinetic/problems/${body.problemId}`, {
    headers: { "x-solvex-test-tenant-id": "tenant:other" },
  });
  assert.equal(crossTenantRead.status, 404);
  const missing = await fetch(`${baseUrl}/kinetic/problems/PRB-${"a".repeat(24)}`, {
    headers: { "x-solvex-test-tenant-id": "tenant:http" },
  });
  assert.equal(missing.status, 404);
});

test("problem submission can be written and read back without inventing a review or signature", async () => {
  const statements: string[] = [];
  const rows = new Map<string, { id: string; tenant_id: string; title: string; description: string }>();
  const sql = {
    async query(text: string, params: readonly unknown[]) {
      statements.push(text);
      if (text.includes("INSERT INTO solvex_enterprise.problem_submissions")) {
        const row = { id: String(params[1]), tenant_id: String(params[0]), title: String(params[3]), description: String(params[4]) };
        rows.set(row.id, row);
        return [row];
      }
      if (text.includes("FROM solvex_enterprise.problem_submissions")) {
        const row = rows.get(String(params[1]));
        return row && row.tenant_id === params[0] ? [row] : [];
      }
      throw new Error("unexpected SQL");
    },
  };
  const written = await writeEligibleProblemSubmission({
    tenantId: "tenant:synthetic-db",
    title: "Pack line throughput bottleneck",
    description: "The packaging work center limits good output and the cause is not measured yet.",
    industry: "customer-provided-category",
    constraints: ["Hold other changes constant"],
    problemId: `PRB-${"b".repeat(24)}`,
  }, sql);
  assert.equal(written.status, "WRITTEN_AND_READ_BACK");
  assert.match(written.durableRecordId ?? "", /^[0-9a-f-]{36}$/);
  assert.deepEqual(written.tablesWritten, ["solvex_enterprise.problem_submissions"]);
  assert.equal(statements.some((text) => /solution_jobs|solution_job_verifications|signature/i.test(text)), false);
  let called = false;
  const blocked = await writeEligibleProblemSubmission({
    tenantId: "tenant:synthetic-db",
    title: "x",
    description: "too short",
    industry: "GENERAL_PURPOSE",
    constraints: [],
    problemId: `PRB-${"c".repeat(24)}`,
  }, { async query() { called = true; return []; } });
  assert.equal(blocked.status, "BLOCKED_SCHEMA_CONSTRAINT");
  assert.equal(called, false);
});

test("remote verifier stays unsubmitted when no authorized token is configured", async () => {
  const previousUrl = process.env.SOLVEX_VERIFIER_BASE_URL;
  const previousToken = process.env.SOLVEX_VERIFIER_REQUEST_TOKEN;
  delete process.env.SOLVEX_VERIFIER_BASE_URL;
  delete process.env.SOLVEX_VERIFIER_REQUEST_TOKEN;
  try {
    const solved = solveUniversally({
      title: "Verifier boundary",
      description: "This synthetic problem must not contact a verifier or invent a signature.",
      tenantId: "tenant:verifier",
      fixtureClass: "SYNTHETIC",
    });
    const remote = await submitConfiguredVerifier({ title: "Verifier boundary", description: "This synthetic problem must not contact a verifier or invent a signature." }, solved);
    assert.deepEqual(remote, { submitted: false, accepted: false, reason: "VERIFIER_NOT_CONFIGURED" });
    assert.equal(solved.verification.factualVerification, "UNVERIFIED");
    assert.equal(solved.verification.structuralIntegrity, "VERIFIED");
    assert.equal(solved.verification.blockers.includes("ENTERPRISE_21_STAGE_PIPELINE_NOT_RUN"), true);
    assert.equal(solved.verification.blockers.includes("21_ORDERED_SOURCE_BOUND_PASSED_STAGE_RECEIPTS_REQUIRED"), false);
  } finally {
    if (previousUrl === undefined) delete process.env.SOLVEX_VERIFIER_BASE_URL;
    else process.env.SOLVEX_VERIFIER_BASE_URL = previousUrl;
    if (previousToken === undefined) delete process.env.SOLVEX_VERIFIER_REQUEST_TOKEN;
    else process.env.SOLVEX_VERIFIER_REQUEST_TOKEN = previousToken;
  }
});

test("candidate intake verifies its own artifact digest without pretending the enterprise stages ran", () => {
  const solved = solveUniversally({
    title: "Candidate integrity boundary",
    description: "This candidate must pass its own artifact integrity check without creating enterprise stage receipts.",
    tenantId: "tenant:candidate-integrity",
    fixtureClass: "SYNTHETIC",
  });
  const valid = assessUniversalCandidate({
    tenantId: solved.tenantId,
    jobId: solved.jobId,
    artifactSource: solved.jitArtifact.source,
    artifactSha256: solved.jitArtifact.sha256,
  });
  assert.equal(valid.state, "ASSESSMENT_COMPLETE");
  assert.equal(valid.integrity, "VERIFIED");
  assert.equal(valid.factual_verdict, "UNVERIFIED");
  assert.equal(valid.release_authorization, "BLOCKED");
  assert.equal(valid.blockers.includes("ENTERPRISE_21_STAGE_PIPELINE_NOT_RUN"), true);

  const tampered = assessUniversalCandidate({
    tenantId: solved.tenantId,
    jobId: solved.jobId,
    artifactSource: solved.jitArtifact.source + "// tampered",
    artifactSha256: solved.jitArtifact.sha256,
  });
  assert.equal(tampered.state, "ASSESSMENT_BLOCKED");
  assert.equal(tampered.integrity, "FAILED");
  assert.deepEqual(tampered.blockers, ["CANDIDATE_ARTIFACT_BINDING_OR_DIGEST_INVALID"]);
});

test("generated validator refuses source that is not the engine template", () => {
  assert.throws(() => executeGeneratedValidator("export function validateRecord(){ return { ok: true, missing: [] }; }", {}), /JIT_EXECUTION_REFUSED/);
});

test("universal processor generates and executes a tenant-bound JIT validator in the sandbox harness", () => {
  const solved = solveUniversally({
    title: "Warehouse receiving discrepancy",
    description: "Receiving records and supplier notices disagree on delivered quantities; the discrepancy must be detected before inventory is updated.",
    tenantId: "tenant:jit-smoke",
    fixtureClass: "SYNTHETIC",
  });
  assert.equal(solved.jitArtifact.tenantId, "tenant:jit-smoke");
  assert.equal(solved.jitArtifact.deployed, false);
  assert.equal(solved.jitArtifact.productionAuthorized, false);
  assert.match(solved.jitArtifact.sha256, /^[a-f0-9]{64}$/);
  assert.equal(solved.jitArtifactSmokeTest.state, "LOCAL_JIT_SMOKE_TEST_PASSED");
  assert.equal(solved.jitArtifactSmokeTest.independentProof, false);
  assert.equal(solved.jitArtifactSmokeTest.productionExecutionAuthorized, false);
  const jitSmoke = smokeTestGeneratedJitArtifact(solved.jitArtifact, solved.decomposition.capabilitiesRequired);
  assert.equal(jitSmoke.state, "LOCAL_JIT_SMOKE_TEST_PASSED");
  assert.equal(jitSmoke.independentProof, false);
  assert.equal(jitSmoke.productionExecutionAuthorized, false);
  const required = Object.fromEntries(
    solved.decomposition.capabilitiesRequired.map((key) => [key, "sandbox-probe"]),
  );
  const validResult = executeGeneratedValidator(solved.jitArtifact.source, required);
  assert.equal(validResult.ok, true);
  assert.deepEqual(Array.from(validResult.missing), []);
  const missingKey = solved.decomposition.capabilitiesRequired[0];
  const incomplete = { ...required };
  delete (incomplete as Record<string, unknown>)[missingKey];
  const invalidResult = executeGeneratedValidator(solved.jitArtifact.source, incomplete);
  assert.equal(invalidResult.ok, false);
  assert.deepEqual(Array.from(invalidResult.missing), [missingKey]);
});

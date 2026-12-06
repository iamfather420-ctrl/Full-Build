import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { app } from "../kinetic-server";
import {
  coerceUniversalSubmission,
  executeGeneratedValidator,
  readBackUniversalReceipt,
  runUniversalAcceptance,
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

test("ten synthetic universal problems stay fail-closed and domain-routed", () => {
  const receipt = runUniversalAcceptance();
  assert.equal(receipt.externalSystemsContacted, false);
  assert.equal(receipt.cases.length, 10);
  for (const item of receipt.cases) {
    assert.equal(item.passed, true, `${item.id} ${item.observed} domain=${item.domain}`);
  }
  assert.equal(receipt.cases.filter((item) => item.adapterInvoked).length, 0);
  assert.equal(receipt.cases.find((item) => item.id === "uncategorized-problem")?.domain, "GENERAL_PURPOSE");
});

test("a vendor product name does not activate a vendor-specific adapter in universal synthesis", () => {
  const receipt = solveUniversally({
    title: "Risk system reporting integration",
    description: "Integrate the risk system with two enterprise reporting platforms. This is a general system-integration problem, not a vendor-specific connector request.",
    category: "public-sector-system-integration",
    tenantId: "tenant:vendor-neutral",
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

test("universal intake route does not require an industry selection", async () => {
  const created = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Municipal orchestra humidity conflict",
      description: "Antique instrument storage conflicts with performer comfort, but no adapter was selected.",
      tenantId: "tenant:http",
      fixtureClass: "SYNTHETIC",
    }),
  });
  assert.equal(created.status, 200);
  const body = await created.json() as {
    problemId: string;
    classification: { primaryDomain: string };
    authorization: { distribution: string };
    domainAdapter: { invoked: boolean };
    catalogExecution: { status: string; executedNodeIds: string[]; verification: string };
    learningAdmission: { admitted: boolean };
    jitArtifactSmokeTest: { state: string; independentProof: boolean; productionExecutionAuthorized: boolean };
  };
  assert.equal(body.classification.primaryDomain, "GENERAL_PURPOSE");
  assert.equal(body.domainAdapter.invoked, false);
  assert.equal(body.authorization.distribution, "BLOCKED");
  assert.equal(body.catalogExecution.status, "NO_CATALOG_TRACK_SELECTED");
  assert.equal(body.catalogExecution.executedNodeIds.length, 0);
  assert.equal(body.catalogExecution.verification, "NOT_VERIFIED");
  assert.equal(body.learningAdmission.admitted, false);
  assert.equal(body.jitArtifactSmokeTest.state, "LOCAL_JIT_SMOKE_TEST_PASSED");
  assert.equal(body.jitArtifactSmokeTest.independentProof, false);
  assert.equal(body.jitArtifactSmokeTest.productionExecutionAuthorized, false);
  const read = await fetch(`${baseUrl}/kinetic/problems/${body.problemId}`);
  assert.equal(read.status, 200);
  const missing = await fetch(`${baseUrl}/kinetic/problems/PRB-${"a".repeat(24)}`);
  assert.equal(missing.status, 404);
  const rejected = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "only title" }),
  });
  assert.equal(rejected.status, 400);
  const acceptance = await fetch(`${baseUrl}/kinetic/universal/acceptance`, { method: "POST" });
  assert.equal(acceptance.status, 200);
  const acceptanceBody = await acceptance.json() as { cases: Array<{ passed: boolean }>; externalSystemsContacted: boolean; releaseAuthorized: boolean };
  assert.equal(acceptanceBody.externalSystemsContacted, false);
  assert.equal(acceptanceBody.releaseAuthorized, false);
  assert.equal(acceptanceBody.cases.length, 10);
  assert.equal(acceptanceBody.cases.every((item) => item.passed), true);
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
    industry: "MANUFACTURING_BOTTLENECK",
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
    assert.equal(solved.verification.blockers.includes("21_ORDERED_SOURCE_BOUND_PASSED_STAGE_RECEIPTS_REQUIRED"), true);
  } finally {
    if (previousUrl === undefined) delete process.env.SOLVEX_VERIFIER_BASE_URL;
    else process.env.SOLVEX_VERIFIER_BASE_URL = previousUrl;
    if (previousToken === undefined) delete process.env.SOLVEX_VERIFIER_REQUEST_TOKEN;
    else process.env.SOLVEX_VERIFIER_REQUEST_TOKEN = previousToken;
  }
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

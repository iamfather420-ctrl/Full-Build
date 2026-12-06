import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { app } from "../kinetic-server";
import {
  coerceUniversalSubmission,
  executeGeneratedValidator,
  readBackUniversalReceipt,
  runUniversalAcceptance,
  solveUniversally,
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
  assert.equal(receipt.cases.filter((item) => item.adapterInvoked).length, 1);
  assert.equal(receipt.cases.find((item) => item.id === "uncategorized-problem")?.domain, "GENERAL_PURPOSE");
});

test("a SAP product name without the SaaS connector signature does not invoke the adapter", () => {
  const receipt = solveUniversally({
    title: "Risk system reporting integration",
    description: "Integrate the risk system with SAP Business Objects and FileNet. This is not a SaaS sales-order connector.",
    category: "public-sector-system-integration",
    tenantId: "tenant:sap-name-only",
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

test("universal intake fails closed when no paradox activates and executes", async () => {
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
  assert.equal(created.status, 409);
  const body = await created.json() as {
    state: string;
    paradoxExecution: { status: string; activatedParadoxIds: string[]; executedParadoxIds: string[] };
    solutionGenerated: boolean;
    jitGenerated: boolean;
  };
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(body.paradoxExecution.activatedParadoxIds.length, 0);
  assert.equal(body.paradoxExecution.executedParadoxIds.length, 0);
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
});

test("synthetic acceptance harness cannot report a successful engine execution", async () => {
  const response = await fetch(`${baseUrl}/kinetic/universal/acceptance`, { method: "POST" });
  assert.equal(response.status, 409);
  const body = await response.json() as { state: string; execution: string; cases: Array<{ passed: boolean; observed: string }>; releaseAuthorized: boolean };
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.execution, "NOT_EXECUTED");
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.cases.every((item) => item.passed === false && item.observed === "PARADOX_EXECUTION_NOT_RUN"), true);
});

test("universal intake executes each activated SAP paradox pathway before synthesis", async () => {
  const created = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "SAP on-prem to SaaS bidirectional sales-order connector",
      description: "Map SAP OData sales orders to the vendor SaaS API. The bidirectional integration must resolve schema mapping, payload acknowledgement, retries, and asynchronous delivery.",
      category: "integration",
      tenantId: "tenant:paradox-execution",
      fixtureClass: "SYNTHETIC",
    }),
  });
  assert.equal(created.status, 200);
  const body = await created.json() as {
    paradoxExecution: {
      status: string;
      activatedParadoxIds: string[];
      executedParadoxIds: string[];
      failedParadoxIds: string[];
      executedNodeIds: string[];
      tracks: Array<{ paradoxCode: string; disposition: string; pathExecutionTrace: Array<{ nodeId: string; status: string; evidenceSha256: string }>; nodes: Array<{ nodeId: string; disposition: string; inputSha256: string; outputSha256: string }> }>;
    };
    solution: unknown;
    jitArtifact: { sha256: string };
  };
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
  assert.ok(body.paradoxExecution.activatedParadoxIds.includes("DFRL-P-018"));
  assert.ok(body.paradoxExecution.activatedParadoxIds.includes("DFRL-P-019"));
  assert.ok(body.paradoxExecution.executedParadoxIds.includes("DFRL-P-018"));
  assert.ok(body.paradoxExecution.executedParadoxIds.includes("DFRL-P-019"));
  assert.deepEqual(body.paradoxExecution.failedParadoxIds, []);
  assert.ok(body.paradoxExecution.executedNodeIds.length > 0);
  assert.equal(body.paradoxExecution.tracks.every((track) => track.disposition === "EXECUTED"), true);
  assert.equal(body.paradoxExecution.tracks.every((track) => track.pathExecutionTrace.some((step) => step.nodeId === "DN-20") && track.pathExecutionTrace.every((step) => /^[a-f0-9]{64}$/.test(step.evidenceSha256))), true);
  assert.equal(body.paradoxExecution.tracks.every((track) => track.nodes.every((node) => /^[a-f0-9]{64}$/.test(node.inputSha256) && /^[a-f0-9]{64}$/.test(node.outputSha256))), true);
  assert.ok(body.solution);
  assert.match(body.jitArtifact.sha256, /^[a-f0-9]{64}$/);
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

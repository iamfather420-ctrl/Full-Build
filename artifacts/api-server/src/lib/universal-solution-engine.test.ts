import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { app } from "../kinetic-server";
import { assessProblemSolution } from "../../../../src/enterprise/independent-verifier";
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

test("Kinetic consumes extracted text as untrusted signals and binds its receipt to the same enterprise job", () => {
  const text = "Supplier invoice mismatch: 4 units; target resolution by 2026-12-01.";
  const extractedSha256 = createHash("sha256").update(text, "utf8").digest("hex");
  const enterpriseProblemId = "423e4567-e89b-42d3-a456-426614174000";
  const enterpriseJobId = "523e4567-e89b-42d3-a456-426614174000";
  const receipt = solveUniversally({
    title: "Achilles and the Tortoise",
    description: "Zeno's Achilles and the Tortoise paradox: Achilles travels faster than the tortoise and must overtake it in finite time despite infinite division of the distance.",
    category: "mathematical analysis",
    tenantId: "tenant:document-engine-test",
    expected_outcome: "Document a reversible test",
    enterpriseProblemId,
    enterpriseJobId,
    supportingDocuments: [{
      id: "623e4567-e89b-42d3-a456-426614174000", problemId: enterpriseProblemId,
      filename: "invoice.txt", mimeType: "text/plain", sizeBytes: 68, sha256: "a".repeat(64),
      extractionStatus: "EXTRACTED", extractedSha256, text,
    }],
  });
  assert.deepEqual(receipt.enterpriseAssociation, { problemId: enterpriseProblemId, jobId: enterpriseJobId });
  assert.equal(receipt.supportingDocumentReceipt[0].includedInSolutionJob, true);
  assert.equal(receipt.supportingDocumentReceipt[0].independentlyVerified, false);
  assert.ok(receipt.solution.supportingDocumentContext.documents[0].signals.includes("FINANCIAL_REFERENCE_PRESENT"));
  assert.ok(receipt.solution.supportingDocumentContext.documents[0].signals.includes("MEASUREMENTS_OR_QUANTITIES_PRESENT"));
  assert.ok(receipt.solution.supportingDocumentContext.documents[0].signals.includes("TIME_REFERENCE_PRESENT"));
  assert.deepEqual(receipt.solution.expectedOutcomes, [{ statement: "Document a reversible test", status: "PROPOSED_NOT_REALIZED" }]);
  assert.doesNotMatch(JSON.stringify(receipt), /Supplier invoice mismatch: 4 units/);
});

test("generated universal candidate passes the independent problem-solution traceability contract", () => {
  const title = "SAP On-Prem to vendor SaaS bidirectional integration";
  const description = "Enterprise client blocking a $150,000/year contract because custom bidirectional data integration between legacy SAP On-Prem ERP and vendor SaaS is unresolved. Supplied financial baseline: $150,000 stuck annual contract value, $50,000 estimated internal development cost, six-week timeline bottleneck. Required deliverable: serverless JIT middleware REST API connector with bidirectional schema mapping and payload verification sandbox. Proposed commercial terms: $15,000 upfront and $2,500 monthly managed API retainer. Treat all figures as customer-supplied and unverified. Do not connect to or modify customer systems."; 
  const receipt = solveUniversally({ title, description, tenantId: "tenant:verifier-contract", fixtureClass: "SYNTHETIC" });
  const assessment = assessProblemSolution({ variables: { title, description }, solution: receipt.solution }, "verifier-test");
  assert.equal(assessment.state, "ASSESSMENT_COMPLETE", JSON.stringify(assessment));
  assert.equal(assessment.integrity, "VERIFIED");
  assert.equal(assessment.factual_verdict, "UNVERIFIED");
  assert.equal(assessment.release_authorization, "BLOCKED");
  assert.equal(assessment.attestation, "NOT_ISSUED");
});

test("descriptive industry categories are accepted and preserved without arbitrary category-length limits", () => {
  const industry = "Industry: Business Operations / Procurement / Project Management / SME Development";
  assert.equal(industry.length, 82);
  const submission = coerceUniversalSubmission({
    title: "Removing Barriers to SME Participation in Major Canadian Projects — Fresh Run",
    description: "Small and medium-sized Canadian businesses need clearer access to major project opportunities and procurement pathways.",
    category: industry,
    tenantId: "tenant:category-boundary",
  });
  assert.equal(submission.category, industry);

  const extendedIndustry = "Sector ".repeat(50);
  const extendedSubmission = coerceUniversalSubmission({
    title: "Extended industry description",
    description: "A valid problem with a detailed customer-provided industry description.",
    category: extendedIndustry,
    tenantId: "tenant:category-boundary",
  });
  assert.equal(extendedSubmission.category, extendedIndustry.trim());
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

test("universal intake requires tenant authentication and blocks before synthesis without complete source-backed pathways", async () => {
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
    solutionGenerated: boolean;
    jitGenerated: boolean;
    releaseAuthorized: boolean;
    paradoxExecution: {
      status: string;
      tenantId: string;
      activatedParadoxIds: string[];
      executedParadoxIds: string[];
      failedParadoxIds: string[];
      verification: string;
      releaseAuthorization: string;
    };
  };
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE", JSON.stringify(body));
  assert.ok(body.paradoxExecution, "blocked intake must return its source-backed paradox execution receipt: " + JSON.stringify(body));
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(body.paradoxExecution.tenantId, "tenant:http");
  assert.equal(body.paradoxExecution.executedParadoxIds.length, 0);
  assert.ok(body.paradoxExecution.activatedParadoxIds.length === 0 || body.paradoxExecution.failedParadoxIds.length > 0);
  assert.equal(body.paradoxExecution.verification, "NOT_VERIFIED");
  assert.equal(body.paradoxExecution.releaseAuthorization, "BLOCKED");

  const rejected = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:http" },
    body: JSON.stringify({ title: "only title" }),
  });
  assert.equal(rejected.status, 400);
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

test("the universal engine preserves all 17 structured engineering sections in its source-bound solution", () => {
  const engineering_spec = {
    businessProblemTitle: "Partner Center recovery",
    industry: "Enterprise IT",
    completeProblemDescription: "Partner operations fail when verification and account workflows are interrupted.",
    operatingEnvironment: "Microsoft partner tenants and authorized administrators.",
    requiredSystemCapabilities: "Discover, diagnose, coordinate remediation, and verify outcomes.",
    requiredInputsDataSources: "Authorized Partner Center records and partner evidence.",
    processingDecisionLogic: "Classify the failure, map requirements, and track corrective actions.",
    integrationInterfaceRequirements: "Use documented Partner Center APIs and approved manual workflows.",
    securityPrivacyAuthorization: "Tenant isolation, least privilege, and explicit authorization.",
    functionalRequirements: "Provide account diagnostics, evidence tracking, and case management.",
    nonfunctionalRequirements: "Secure, auditable, resilient, and maintainable.",
    constraintsProhibitedBehaviors: "Never bypass Microsoft controls or invent evidence.",
    failureHandlingRecovery: "Preserve state and fail closed on unavailable dependencies.",
    requiredOutputsDeliverables: "Working application, integrations, tests, and documentation.",
    verificationAcceptanceCriteria: "Test supported workflows with evidence-backed pass/fail results.",
    productionDeploymentRequirements: "Reproducible deployment, monitoring, backups, and rollback.",
    finalEndResult: "A working and independently verified partner recovery system.",
  };
  const submission = coerceUniversalSubmission({
    title: engineering_spec.businessProblemTitle,
    description: engineering_spec.completeProblemDescription,
    category: engineering_spec.industry,
    tenantId: "tenant:17-section",
    engineering_spec,
  });
  assert.deepEqual(submission.engineering_spec, engineering_spec);
  const solved = solveUniversally(submission);
  assert.deepEqual(solved.solution.engineeringSpecification, engineering_spec);
  assert.match(solved.integrity.problemSha256, /^[a-f0-9]{64}$/);
  assert.ok(solved.solution.architecture.some(item => item.includes("17-section")));
});

test("the universal engine rejects incomplete structured engineering specifications", () => {
  assert.throws(() => coerceUniversalSubmission({
    title: "Incomplete engineering intake",
    description: "This submission omits required engineering sections.",
    engineering_spec: { businessProblemTitle: "Incomplete" },
  }), (error: unknown) => error instanceof UniversalSubmissionError && error.code === "INVALID_ENGINEERING_SPEC");
});

test("remote verifier receives the complete engineering specification and HTTP 200 alone is not acceptance", async () => {
  const previousUrl = process.env.SOLVEX_VERIFIER_BASE_URL;
  const previousToken = process.env.SOLVEX_VERIFIER_REQUEST_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.SOLVEX_VERIFIER_BASE_URL = "https://verifier.example";
  process.env.SOLVEX_VERIFIER_REQUEST_TOKEN = "verifier-request-token-at-least-32-bytes";
  const engineering_spec = {
    businessProblemTitle: "Verifier binding test", industry: "Enterprise IT",
    completeProblemDescription: "Verify the exact 17-section problem and solution contract.",
    operatingEnvironment: "Synthetic environment.", requiredSystemCapabilities: "Validate.",
    requiredInputsDataSources: "Synthetic source.", processingDecisionLogic: "Check.",
    integrationInterfaceRequirements: "No external integration.", securityPrivacyAuthorization: "Tenant scoped.",
    functionalRequirements: "Validate sections.", nonfunctionalRequirements: "Bounded.",
    constraintsProhibitedBehaviors: "No fabricated proof.", failureHandlingRecovery: "Fail closed.",
    requiredOutputsDeliverables: "Verifier result.", verificationAcceptanceCriteria: "All fields required.",
    productionDeploymentRequirements: "Not a production deployment.", finalEndResult: "Verified test contract.",
  };
  const submission = coerceUniversalSubmission({
    title: engineering_spec.businessProblemTitle,
    description: engineering_spec.completeProblemDescription,
    category: engineering_spec.industry,
    tenantId: "tenant:verifier-binding",
    engineering_spec,
  });
  const receipt = solveUniversally(submission);
  try {
    globalThis.fetch = (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const variables = body.variables as Record<string, unknown>;
      assert.deepEqual(variables.engineering_spec, engineering_spec);
      return new Response(JSON.stringify({
        state: "ASSESSMENT_COMPLETE", integrity: "VERIFIED",
        factual_verdict: "UNVERIFIED", release_authorization: "BLOCKED", attestation: "NOT_ISSUED",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const unverified = await submitConfiguredVerifier(submission, receipt);
    assert.equal(unverified.submitted, true);
    assert.equal(unverified.accepted, false);

    globalThis.fetch = (async () => new Response(JSON.stringify({
      state: "ASSESSMENT_COMPLETE", integrity: "VERIFIED",
      factual_verdict: "VERIFIED", release_authorization: "AUTHORIZED", attestation: "ISSUED",
    }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const verified = await submitConfiguredVerifier(submission, receipt);
    assert.equal(verified.submitted, true);
    assert.equal(verified.accepted, true);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SOLVEX_VERIFIER_BASE_URL;
    else process.env.SOLVEX_VERIFIER_BASE_URL = previousUrl;
    if (previousToken === undefined) delete process.env.SOLVEX_VERIFIER_REQUEST_TOKEN;
    else process.env.SOLVEX_VERIFIER_REQUEST_TOKEN = previousToken;
  }
});

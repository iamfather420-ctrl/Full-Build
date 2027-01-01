import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { app, shouldInitializeTetherNodes, shouldRunB2bBootExecution } from "./kinetic-server";
import { solveUniversally } from "./lib/universal-solution-engine";
import { createCrystalClearManifest, verifyCrystalClearManifest } from "./lib/crystal-clear-gate";
import { kernelStatus, resolveHeuristic } from "./lib/heuristic-kernel";
import { runTetherNetwork, runUniversalTriggers } from "./lib/tether-network";
import { getPhysicalNodeCount, getWorkerStatus, initializeWorkerPool, shutdownWorkerPool, triggerConsensusProbe } from "./lib/workers";
import { FileLearningBubbleStore } from "../../../src/brain/FileLearningBubbleStore";
import cors from "cors";
import express from "express";
import { applySecurityHeaders, solvexCorsOrigin } from "./lib/http-security";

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
  await shutdownWorkerPool();
});

test("healthz sets baseline browser security headers and hides X-Powered-By", async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(response.headers.get("strict-transport-security") ?? "", /max-age=31536000/);
  assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
});

test("legacy app CORS does not reflect an arbitrary Origin", async () => {
  const appSource = readFileSync(new URL("./app.ts", import.meta.url), "utf8");
  assert.match(appSource, /solvexCorsOrigin/);
  assert.doesNotMatch(appSource, /origin:\s*true/);

  const probe = express();
  probe.use(applySecurityHeaders);
  probe.use(cors({ origin: solvexCorsOrigin, credentials: true }));
  probe.get("/probe", (_req, res) => res.status(200).json({ ok: true }));
  const server = probe.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("CORS probe did not bind a TCP port.");
    const evil = await fetch(`http://127.0.0.1:${address.port}/probe`, {
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(evil.headers.get("access-control-allow-origin"), null);
    const allowed = await fetch(`http://127.0.0.1:${address.port}/probe`, {
      headers: { Origin: "https://uarefake.space" },
    });
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://uarefake.space");
    assert.equal(allowed.headers.get("x-content-type-options"), "nosniff");
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("healthz prefers the active Render deployment SHA over a static fallback", async () => {
  const previousRenderCommit = process.env.RENDER_GIT_COMMIT;
  const previousStaticCommit = process.env.SOLVEX_BUILD_COMMIT;
  process.env.RENDER_GIT_COMMIT = "render-deployment-sha";
  process.env.SOLVEX_BUILD_COMMIT = "stale-static-sha";
  try {
    const response = await fetch(`${baseUrl}/healthz`);
    const body = await response.json() as Record<string, unknown>;
    assert.equal(response.status, 200);
    assert.equal(body.buildCommit, "render-deployment-sha");
  } finally {
    if (previousRenderCommit === undefined) delete process.env.RENDER_GIT_COMMIT;
    else process.env.RENDER_GIT_COMMIT = previousRenderCommit;
    if (previousStaticCommit === undefined) delete process.env.SOLVEX_BUILD_COMMIT;
    else process.env.SOLVEX_BUILD_COMMIT = previousStaticCommit;
  }
});

test("universal connector preview route refuses unauthenticated requests without contacting external systems", async () => {
  const response = await fetch(`${baseUrl}/kinetic/universal-connector/preview`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  const body = await response.json() as Record<string, unknown>;
  assert.ok(response.status === 401 || response.status === 503);
  assert.equal(body.externalSystemsContacted, false);
});

test("universal connector preview requires a matching authenticated tenant context", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "connector-preview-test-token";
  const headers = {
    "content-type": "application/json",
    authorization: "Bearer connector-preview-test-token",
    "x-solvex-tenant-id": "tenant-a",
  };
  const payload = {
    tenantId: "tenant-b",
    connectorId: "orders-v1",
    sourceSystem: "orders-api",
    targetSystem: "fulfillment-api",
    sourceSchema: { type: "object", required: ["orderId"], properties: { orderId: { type: "string" } } },
    targetSchema: { type: "object", required: ["externalId"], properties: { externalId: { type: "string" } } },
    mapping: [{ from: "orderId", to: "externalId", required: true }],
    payload: { orderId: "O-17" },
    idempotencyKey: "O-17-v1",
  };
  try {
    const mismatch = await fetch(`${baseUrl}/kinetic/universal-connector/preview`, {
      method: "POST", headers, body: JSON.stringify(payload),
    });
    const mismatchBody = await mismatch.json() as Record<string, unknown>;
    assert.equal(mismatch.status, 403);
    assert.equal(mismatchBody.state, "TENANT_CONTEXT_MISMATCH");
    assert.equal(mismatchBody.externalSystemsContacted, false);

    const missingContext = await fetch(`${baseUrl}/kinetic/universal-connector/preview`, {
      method: "POST",
      headers: { ...headers, "x-solvex-tenant-id": "" },
      body: JSON.stringify({ ...payload, tenantId: "tenant-a" }),
    });
    const missingBody = await missingContext.json() as Record<string, unknown>;
    assert.equal(missingContext.status, 400);
    assert.equal(missingBody.state, "TENANT_CONTEXT_REQUIRED");

    const accepted = await fetch(`${baseUrl}/kinetic/universal-connector/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...payload, tenantId: "tenant-a" }),
    });
    const acceptedBody = await accepted.json() as Record<string, any>;
    assert.equal(accepted.status, 200);
    assert.equal(acceptedBody.tenantId, "tenant-a");
    assert.equal(acceptedBody.state, "MAPPED_PREVIEW_ONLY");
    assert.equal(acceptedBody.externalSystemsContacted, false);
    assert.equal(acceptedBody.persisted, false);
    assert.equal(acceptedBody.productionWriteAuthorized, false);
    assert.equal(acceptedBody.releaseAuthorized, false);
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("Tether node grid is disabled unless explicitly enabled", () => {
  assert.equal(shouldInitializeTetherNodes({}), false);
  assert.equal(shouldInitializeTetherNodes({ SOLVEX_TETHER_NODES_ENABLED: "false" }), false);
  assert.equal(shouldInitializeTetherNodes({ SOLVEX_TETHER_NODES_ENABLED: "true" }), true);
});

test("B2B boot execution requires explicit second approval", () => {
  assert.equal(shouldRunB2bBootExecution({ SOLVEX_B2B_EXECUTION_ON_BOOT: "true" }), false);
  assert.equal(shouldRunB2bBootExecution({ SOLVEX_B2B_EXECUTION_ON_BOOT: "true", SOLVEX_B2B_EXECUTION_ON_BOOT_APPROVED: "true" }), true);
  assert.equal(shouldRunB2bBootExecution({ SOLVEX_B2B_EXECUTION_ON_BOOT: "false", SOLVEX_B2B_EXECUTION_ON_BOOT_APPROVED: "true" }), false);
});

test("Kinetic kernel loads all 120 existing formal contracts as resolution keys", () => {
  const status = kernelStatus();
  assert.equal(status.historicalKeys, 120);
  assert.equal(status.formalContracts, 120);
  assert.deepEqual(status.registryComposition, { dfrl: 88, dh: 32 });
  const result = resolveHeuristic({
    category: "b2b-cash-flow",
    entropy: 0.5,
    ageMs: 0,
    title: "Russell set membership and Barber self-reference",
  });
  assert.ok(result.primaryKey);
  assert.ok(result.secondaryKey);
  assert.notEqual(result.primaryKey, result.secondaryKey);
  assert.ok(result.directive.includes(result.primaryKey));
  assert.ok(result.directive.includes(result.secondaryKey));
  assert.equal(result.confidenceSemantics, "HEURISTIC_KEY_SCORE_NOT_CALIBRATED_PROBABILITY_OR_PROOF");
  assert.match(result.rationale, /not independent verification/i);

  const unmatched = resolveHeuristic({
    category: "governance",
    entropy: 0.5,
    ageMs: 0,
    title: "Transparency privacy accountability and confidentiality",
  });
  assert.equal(unmatched.solutionType, "SOVEREIGN_HOLD");
  assert.equal(unmatched.confidence, 0);
  assert.match(unmatched.directive, /next universal trigger cycle/i);
});

test("Kinetic key selection uses business constraints when the title and description are generic", () => {
  const constraints = [
    "Supplier coordination, partner collaboration, cooperation, partnership, and subcontracting can make individually rational decisions reduce the shared project outcome.",
    "Eligibility qualification and subgroup aggregation can reverse an overall capability assessment.",
  ];
  const title = [
    "Customer operations platform",
    "Build an integrated workflow across marketing, sales, administration, support, and research.",
    "CONSTRAINTS:",
    ...constraints,
  ].join("\n");
  const result = resolveHeuristic({
    category: "business operations",
    entropy: 0.5,
    ageMs: 0,
    title,
  });
  assert.match(result.primaryKey ?? "", /^DH-P-018\b/);
  assert.match(result.secondaryKey ?? "", /^DH-P-019\b/);
  const selectedIds = [result.primaryKey, result.secondaryKey]
    .flatMap((key) => {
      const match = key?.match(/^(?:DH|DFRL)-P-\d{3}/);
      return match ? [match[0]] : [];
    });
  const problem = {
    title: "Customer operations platform",
    description: "Build an integrated workflow across marketing, sales, administration, support, and research.",
    category: "business operations",
    constraints,
  };
  const network = runTetherNetwork(problem, [], selectedIds);
  assert.equal(network.corpus.considered, 120);
  assert.ok(network.corpus.activated >= selectedIds.length);
  assert.ok(selectedIds.every((id) => network.paradox_activations.some((item: any) => item.id === id && item.status === "ACTIVATED")));
  assert.ok(network.tether_bubble.events.some((event: any) =>
    event.relation === "customer-intake bounded deterministic execution" && event.to === "DN-48"
  ));
});

test("BDC SME procurement problem selects two explicit institutional comparison lenses", () => {
  const result = resolveHeuristic({
    category: "Business Operations / Procurement / Project Management / SME Development",
    entropy: 0.5,
    ageMs: 0,
    title: [
      "Removing Barriers to SME Participation in Major Canadian Projects",
      "Small and medium-sized Canadian businesses need to identify project opportunities, navigate procurement requirements, assess qualification and eligibility criteria, find compatible business partners, break large contracts into subcontracting opportunities, and evaluate financial and delivery risks.",
      "Compare documented capabilities, partner coordination, subcontracting pathways, and aggregated qualification assessments.",
    ].join("\n"),
  });
  assert.notEqual(result.solutionType, "SOVEREIGN_HOLD");
  assert.match(result.primaryKey ?? "", /^DH-P-018\b/);
  assert.match(result.secondaryKey ?? "", /^DH-P-019\b/);
  assert.notEqual(result.primaryKey, result.secondaryKey);
  assert.equal(result.confidenceSemantics, "HEURISTIC_KEY_SCORE_NOT_CALIBRATED_PROBABILITY_OR_PROOF");
  assert.match(result.rationale, /not independent verification/i);
});

test("universal trigger evaluation runs all 120 contracts without consulting nodes", () => {
  const result = runUniversalTriggers({
    title: "Conflicting measurements",
    description: "Two independent observations report incompatible values for the same measurement. Preserve uncertainty and identify the evidence needed to distinguish them.",
    category: "customer-provided",
    constraints: [
      "Russell set membership and self-reference create an unrestricted set-theory contradiction.",
      "Barber self-reference creates a second set-theory contradiction that must be analyzed independently.",
    ],
  });
  assert.ok(result.corpus.activated > 0);
  assert.equal(result.corpus.considered, 120);
  assert.deepEqual(result.corpus.composition, { dfrl: 88, dh: 32 });
  assert.equal(result.brain.canonical_nodes, 0);
  assert.equal(result.brain.activated_nodes, 0);
  assert.equal(result.tether_bubble.event_links, 0);
  assert.equal(result.execution_semantics, "CORPUS_DERIVED_TRIGGER_EVALUATION_ONLY; NO_NODE_EXECUTION_OR_PROPAGATION");
});

test("node-free Kinetic solve completes trigger, synthesis, sandbox and JIT stages without node calls", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve-node-free`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:node-free-test" },
    body: JSON.stringify({
      title: "Conflicting measurements",
      tenantId: "tenant:attacker",
      description: "Two independent observations report incompatible values for the same measurement. Preserve uncertainty and identify the evidence needed to distinguish them.",
      category: "customer-provided",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.executionMode, "NODE_FREE_UNIVERSAL_TRIGGER_MODE");
  assert.equal(body.universalEngine.tenantId, "tenant:node-free-test");
  assert.equal(body.triggerEvaluation.corpus.considered, 120);
  assert.deepEqual(body.triggerEvaluation.corpus.composition, { dfrl: 88, dh: 32 });
  assert.equal(body.paradoxEngineExecution.executed, body.triggerEvaluation.status === "UNIVERSAL_TRIGGERS_ACTIVATED" && body.triggerEvaluation.corpus.activated > 0);
  assert.equal(body.jitProofTerminal.checks.find((check: { command: string }) => check.command === "confirm engine execution")?.passed, body.paradoxEngineExecution.executed);
  assert.equal(body.nodeExecution.nodesInvoked, 0);
  assert.equal(body.nodeExecution.nodeTopologyConsulted, false);
  assert.equal(body.universalEngine.paradoxEater.canonicalNodes, 0);
  assert.equal(body.release.status, "BLOCKED");
  assert.equal(body.release.factualVerification, "UNVERIFIED");
  assert.equal(body.release.productionExecution, "NOT_AUTHORIZED");
  assert.equal(body.jitProofTerminal.independentCustomerProof, false);
  assert.ok(["PROOF_PASSED", "PROOF_FAILED"].includes(body.jitProofTerminal.terminalStatus));
});

test("public node-free solve does not accept the internal service token as customer authentication", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-only-test-token";
  try {
    const response = await fetch(`${baseUrl}/kinetic/solve-node-free`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer internal-only-test-token",
      },
      body: JSON.stringify({
        title: "Public route must remain OIDC-only",
        description: "A service token must not be accepted as a browser tenant session.",
        tenantId: "tenant:attacker",
      }),
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).state, "AUTHENTICATED_TENANT_REQUIRED");
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("internal Kinetic execution accepts the existing 82-character industry category", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-category-boundary-test-token";
  const tenantId = "tenant:category-boundary";
  const category = "Industry: Business Operations / Procurement / Project Management / SME Development";
  assert.equal(category.length, 82);
  try {
    const response = await fetch(`${baseUrl}/kinetic/internal/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer internal-category-boundary-test-token",
      },
      body: JSON.stringify({
        title: "Removing Barriers to SME Participation in Major Canadian Projects — Fresh Run",
        description: "Small and medium-sized Canadian businesses need clearer access to major project opportunities and procurement pathways. Compare documented capabilities, partner coordination, subcontracting pathways, and aggregated qualification assessments.",
        category,
        tenantId,
      }),
    });
    const body = await response.json() as Record<string, any>;
    assert.notEqual(response.status, 413, JSON.stringify(body));
    assert.notEqual(body.error, "problem input exceeds supported length");
    assert.equal(body.input.category, category);
    assert.ok([200, 409].includes(response.status), JSON.stringify({ status: response.status, body }));
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("internal Kinetic execution accepts 18 continuation constraints", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-constraint-capacity-test-token";
  const tenantId = "tenant:constraint-capacity";
  const constraints = [
    "This is a NEW RUN continuing an EXISTING Motorola project.",
    "Preserve the original problem, solution, artifacts, and evidence.",
    "Do not overwrite or reset the original successful run.",
    "Use the original run IDs as continuation references.",
    "Inspect existing generated output before generating replacements.",
    "Identify the actual missing implementation before modifying anything.",
    "Target Motorola XT2417-1, codename fogo.",
    "Target Android 15 and ARM64.",
    "Generate a genuine installable APK, not a JSON or validator substitute.",
    "Preserve Android OS and existing device functionality.",
    "No root access, bootloader unlocking, or firmware flashing.",
    "Support offline functionality.",
    "Support Bluetooth file transfer.",
    "Verify the actual APK and its SHA256.",
    "Record genuine build and test receipts.",
    "Preserve all 21 stages, 46 gates, 54 nodes, and 120 paradoxes.",
    "Do not fabricate execution, verification, or deployment results.",
    "Keep production release blocked until its required proof and authorization exist.",
  ];
  assert.equal(constraints.length, 18);
  try {
    const response = await fetch(`${baseUrl}/kinetic/internal/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer internal-constraint-capacity-test-token",
      },
      body: JSON.stringify({
        title: "Continue Motorola SOLVEX ARM64 Android terminal",
        description: "Continue the existing Motorola Android project and repair the missing APK generation and verification path.",
        category: "Mobile Technology",
        tenantId,
        constraints,
      }),
    });
    const body = await response.json() as Record<string, any>;
    assert.notEqual(body.error, "constraints must be a bounded string array", JSON.stringify(body));
    assert.notEqual(response.status, 400, JSON.stringify(body));
    assert.ok([200, 409].includes(response.status), JSON.stringify({ status: response.status, body }));
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("internal full solve blocks synthesis when source-backed paradox pathways are incomplete", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-full-solve-test-token";
  const endpoint = `${baseUrl}/kinetic/internal/execute`;
  const payload = {
    title: "PROVE ℵ₀",
    description: "PROVE ℵ₀ within the Solvex System",
    category: "SolveX",
    tenantId: "tenant:internal-full-solve",
  };
  try {
    const anonymous = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    assert.equal(anonymous.status, 401);
    const accepted = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer internal-full-solve-test-token" },
      body: JSON.stringify(payload),
    });
    const body = await accepted.json() as Record<string, any>;
    assert.equal(accepted.status, 409);
    assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
    assert.equal(body.paradoxExecution.tenantId, "tenant:internal-full-solve");
    assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
    assert.equal(body.routingAssessment.solutionType, "SOVEREIGN_HOLD");
    assert.ok(body.routingAssessment.executionPath.includes("NO_TWO_KEY_MATCH:SOVEREIGN_HOLD"));
    assert.equal(body.activationDiagnostics.activatedParadoxCount, 0);
    assert.equal(body.paradoxExecution.activatedParadoxIds.length, 0);
    assert.equal(body.solutionGenerated, false);
    assert.equal(body.jitGenerated, false);
    assert.equal(body.releaseAuthorized, false);
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("matched Achilles and Tortoise input executes the source-backed paradox path and permits private JIT readback only", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-achilles-test-token";
  const tenantId = "tenant:achilles-followthrough";
  const enterpriseProblemId = "423e4567-e89b-42d3-a456-426614174000";
  const enterpriseJobId = "523e4567-e89b-42d3-a456-426614174000";
  const documentText = "Incident report: 4 units failed by 2026-12-01; supplier mismatch.";
  const extractedSha256 = createHash("sha256").update(documentText, "utf8").digest("hex");
  const document = {
    id: "623e4567-e89b-42d3-a456-426614174000", problemId: enterpriseProblemId,
    filename: "incident.txt", mimeType: "text/plain", sizeBytes: 64,
    sha256: "a".repeat(64), extractionStatus: "EXTRACTED", extractedSha256, text: documentText,
  };
  const headers = {
    "content-type": "application/json",
    authorization: "Bearer internal-achilles-test-token",
    "x-solvex-tenant-id": tenantId,
  };
  const endpoint = `${baseUrl}/kinetic/internal/execute`;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Achilles and the Tortoise",
        description: "Zeno's Achilles and the Tortoise paradox: Achilles travels faster than the tortoise and must overtake it in finite time despite infinite division of the distance.",
        category: "mathematical analysis",
        tenantId,
        enterpriseProblemId,
        enterpriseJobId,
        expected_outcome: "Document a reproducible, reversible test",
        constraints: ["Do not change production systems"],
        documents: [document],
      }),
    });
    const body = await response.json() as Record<string, any>;
    console.log("ACHILLES_FOLLOWTHROUGH_RESPONSE", JSON.stringify(body));
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.status, "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED", JSON.stringify(body));
    assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
    assert.ok(body.paradoxExecution.activatedParadoxIds.length >= 1);
    assert.deepEqual(body.paradoxExecution.failedParadoxIds, []);
    assert.ok(body.paradoxExecution.executedNodeIds.includes("DN-48"));
    assert.equal(body.verification.status, "NOT_VERIFIED");
    assert.equal(body.crystalClear.distribution.status, "BLOCKED");
    assert.equal(body.crystalClear.distribution.authorized, false);
    assert.equal(body.universalEngine.authorization.distribution, "BLOCKED");
    assert.equal(body.universalEngine.tenantId, tenantId);
    assert.deepEqual(body.universalEngine.enterpriseAssociation, { problemId: enterpriseProblemId, jobId: enterpriseJobId });
    assert.equal(body.universalEngine.supportingDocumentReceipt.length, 1);
    assert.equal(body.universalEngine.supportingDocumentReceipt[0].id, document.id);
    assert.equal(body.universalEngine.supportingDocumentReceipt[0].problemId, enterpriseProblemId);
    assert.equal(body.universalEngine.supportingDocumentReceipt[0].extractedSha256, extractedSha256);
    assert.equal(body.universalEngine.supportingDocumentReceipt[0].includedInSolutionJob, true);
    assert.equal(body.universalEngine.supportingDocumentReceipt[0].independentlyVerified, false);
    assert.deepEqual(body.solution.expectedOutcomes, [{ statement: "Document a reproducible, reversible test", status: "PROPOSED_NOT_REALIZED" }]);
    assert.ok(body.solution.supportingDocumentContext.documents[0].signals.includes("MEASUREMENTS_OR_QUANTITIES_PRESENT"));
    assert.ok(body.solution.supportingDocumentContext.documents[0].signals.includes("TIME_REFERENCE_PRESENT"));
    assert.doesNotMatch(JSON.stringify(body.solution), /Incident report: 4 units failed/);
    assert.match(body.universalEngine.jitArtifactSha256, /^[a-f0-9]{64}$/);

    const readback = await fetch(`${baseUrl}/kinetic/jit/artifacts/${encodeURIComponent(body.universalEngine.problemId)}`, {
      headers: {
        authorization: "Bearer internal-achilles-test-token",
        "x-solvex-tenant-id": tenantId,
      },
    });
    const artifact = await readback.json() as Record<string, any>;
    assert.equal(readback.status, 200);
    assert.equal(artifact.tenantId, tenantId);
    assert.equal(artifact.problemId, body.universalEngine.problemId);
    assert.equal(artifact.artifactSha256, body.universalEngine.jitArtifactSha256);
    assert.equal(artifact.delivery, "SANDBOX_REVIEW_ONLY");
    assert.equal(artifact.productionAuthorized, false);
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("internal Kinetic receiver rejects mismatched extracted digests and cross-problem documents", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-document-rejection-test-token";
  const tenantId = "tenant:document-rejection-test";
  const problemId = "423e4567-e89b-42d3-a456-426614174000";
  const jobId = "523e4567-e89b-42d3-a456-426614174000";
  const text = "Inspection recorded 3 failed units.";
  const digest = createHash("sha256").update(text, "utf8").digest("hex");
  const document = {
    id: "623e4567-e89b-42d3-a456-426614174000", problemId, filename: "inspection.txt",
    mimeType: "text/plain", sizeBytes: Buffer.byteLength(text), sha256: "a".repeat(64),
    extractionStatus: "EXTRACTED", extractedSha256: digest, text,
  };
  const submit = async (invalidDocument: typeof document) => fetch(`${baseUrl}/kinetic/internal/execute`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer internal-document-rejection-test-token",
      "x-solvex-tenant-id": tenantId,
    },
    body: JSON.stringify({
      title: "Achilles and the Tortoise",
      description: "Zeno's Achilles and the Tortoise paradox must be resolved without contacting live systems.",
      category: "mathematical analysis", tenantId, enterpriseProblemId: problemId, enterpriseJobId: jobId,
      expected_outcome: "Test reversibly", constraints: [], documents: [invalidDocument],
    }),
  });
  try {
    const badDigest = await submit({ ...document, extractedSha256: "b".repeat(64) });
    assert.equal(badDigest.status, 400);
    assert.match((await badDigest.json() as { error: string }).error, /extracted-content digest/);
    const wrongProblem = await submit({ ...document, problemId: "723e4567-e89b-42d3-a456-426614174000" });
    assert.equal(wrongProblem.status, 400);
    assert.match((await wrongProblem.json() as { error: string }).error, /document association.*invalid/);
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("captured cross-system data fragmentation B2B problem reports its actual deterministic key routing", async () => {
  const title = "Cross-System Data Fragmentation and Manual Workflow Reconciliation";
  const description = "Mid-market and enterprise organizations rely on dozens of disconnected legacy databases, ERPs, CRMs, and specialized SaaS tools that do not natively communicate. Because critical operational and financial data is trapped in isolated silos, employees spend thousands of hours manually exporting spreadsheets, cross-referencing records, and reconciling discrepancies across platforms. This operational friction delays revenue recognition, causes supply chain blind spots, and introduces costly human errors. The desired outcome is an automated, intelligent integration layer that unifies data in real time, executes cross-platform workflows end-to-end without human intervention, and maintains a single, verifiable source of truth.";
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-b2b-followthrough-token";
  const tenantId = "tenant:b2b-followthrough";
  try {
    const response = await fetch(`${baseUrl}/kinetic/internal/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer internal-b2b-followthrough-token",
        "x-solvex-tenant-id": tenantId,
      },
      body: JSON.stringify({ title, description, category: "Enterprise Operations", tenantId }),
    });
    const body = await response.json() as Record<string, any>;
    console.log("B2B_FOLLOWTHROUGH_ROUTING", JSON.stringify({
      httpStatus: response.status,
      success: body.success,
      status: body.status,
      solutionType: body.routingAssessment?.solutionType,
      primaryKey: body.routingAssessment?.primaryKey,
      secondaryKey: body.routingAssessment?.secondaryKey,
      executionPath: body.routingAssessment?.executionPath ?? body.universalEngine?.routingAssessment?.executionPath,
      activatedParadoxIds: body.paradoxExecution?.activatedParadoxIds ?? [],
      executedNodeIds: body.paradoxExecution?.executedNodeIds ?? [],
      jitArtifactSha256: body.universalEngine?.jitArtifactSha256 ?? null,
    }));
    assert.ok(response.status === 200 || response.status === 409);
    if (response.status === 409) {
      assert.equal(body.routingAssessment?.solutionType, "SOVEREIGN_HOLD");
      assert.equal(body.paradoxExecution?.activatedParadoxIds?.length ?? 0, 0);
      assert.equal(body.releaseAuthorized, false);
    } else {
      assert.equal(body.success, true);
      assert.equal(body.status, "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED");
      assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
      assert.deepEqual([...body.paradoxExecution.activatedParadoxIds].sort(), ["DFRL-P-017", "DFRL-P-019"]);
      assert.deepEqual([...body.paradoxExecution.executedParadoxIds].sort(), ["DFRL-P-017", "DFRL-P-019"]);
      assert.deepEqual(body.paradoxExecution.failedParadoxIds, []);
      assert.ok(body.paradoxExecution.executedNodeIds.includes("DN-48"));
      assert.equal(body.universalEngine.classification.primaryDomain, "GENERAL_PURPOSE");
      assert.equal(body.universalEngine.domainAdapter.invoked, false);
      assert.equal(body.universalEngine.verification.status, "NOT_VERIFIED");
      assert.equal(body.universalEngine.authorization.distribution, "BLOCKED");
      assert.equal(body.crystalClear.distribution.authorized, false);
      assert.match(body.universalEngine.jitArtifactSha256, /^[a-f0-9]{64}$/);
      const readback = await fetch(`${baseUrl}/kinetic/jit/artifacts/${encodeURIComponent(body.universalEngine.problemId)}`, {
        headers: {
          authorization: "Bearer internal-b2b-followthrough-token",
          "x-solvex-tenant-id": tenantId,
        },
      });
      const artifact = await readback.json() as Record<string, any>;
      assert.equal(readback.status, 200);
      assert.equal(artifact.tenantId, tenantId);
      assert.equal(artifact.problemId, body.universalEngine.problemId);
      assert.equal(artifact.artifactSha256, body.universalEngine.jitArtifactSha256);
      assert.equal(artifact.delivery, "SANDBOX_REVIEW_ONLY");
      assert.equal(artifact.productionAuthorized, false);
    }
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("internal node-free solve requires service authentication and binds the tenant", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-solve-test-token";
  const endpoint = `${baseUrl}/kinetic/internal/solve-node-free`;
  const payload = {
    title: "Internal service solve",
    description: "Synthetic node-free service test. Do not contact external systems or execute production changes.",
    category: "customer-provided",
    tenantId: "tenant:internal-solve-test",
  };
  try {
    const anonymous = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(anonymous.status, 401);

    const invalidToken = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer wrong-token" },
      body: JSON.stringify(payload),
    });
    assert.equal(invalidToken.status, 401);

    const missingTenant = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer internal-solve-test-token" },
      body: JSON.stringify({ ...payload, tenantId: "" }),
    });
    assert.equal(missingTenant.status, 400);

    const accepted = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer internal-solve-test-token" },
      body: JSON.stringify(payload),
    });
    const body = await accepted.json() as Record<string, any>;
    assert.equal(accepted.status, 200);
    assert.equal(body.universalEngine.tenantId, "tenant:internal-solve-test");
    assert.equal(body.executionMode, "NODE_FREE_UNIVERSAL_TRIGGER_MODE");
    assert.equal(body.release.productionExecution, "NOT_AUTHORIZED");
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("internal problem receipt readback requires service authentication and tenant ownership", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "internal-readback-test-token";
  const solved = solveUniversally({
    title: "Internal readback test",
    description: "Synthetic test receipt for the service-only tenant-scoped readback endpoint.",
    tenantId: "tenant:internal-readback-owner",
    fixtureClass: "SYNTHETIC",
  });
  const endpoint = `${baseUrl}/kinetic/internal/problems/${solved.problemId}`;
  const headers = { authorization: "Bearer internal-readback-test-token", "x-solvex-tenant-id": "tenant:internal-readback-owner" };
  try {
    const anonymous = await fetch(endpoint);
    assert.equal(anonymous.status, 401);

    const otherTenant = await fetch(endpoint, {
      headers: { ...headers, "x-solvex-tenant-id": "tenant:internal-readback-other" },
    });
    assert.equal(otherTenant.status, 404);

    const owner = await fetch(endpoint, { headers });
    assert.equal(owner.status, 200);
    assert.equal((await owner.json()).tenantId, "tenant:internal-readback-owner");
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("node-free Kinetic solve rejects anonymous callers before running the paradox engine", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve-node-free`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Anonymous solver call",
      description: "This request must be rejected before the engine executes.",
      tenantId: "tenant:attacker",
    }),
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).state, "AUTHENTICATED_TENANT_REQUIRED");
});

test("node-free Kinetic proof refuses a candidate when zero paradox triggers activate", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve-node-free`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:zero-trigger-test" },
    body: JSON.stringify({ title: "xqzvplm-8472", description: "qzxvplm vkjhtr 9381 bcfwqz nmlkpt yxrvjd", category: "qzxvplm" }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.triggerEvaluation.status, "NO_UNIVERSAL_TRIGGER_ACTIVATED");
  assert.equal(body.triggerEvaluation.corpus.activated, 0);
  assert.equal(body.paradoxEngineExecution.executed, false);
  assert.equal(body.paradoxEngineExecution.status, "PARADOX_ENGINE_NOT_EXECUTED");
  assert.equal(body.jitProofTerminal.checks.find((check: { command: string }) => check.command === "confirm engine execution")?.passed, false);
  assert.equal(body.jitProofTerminal.terminalStatus, "PROOF_FAILED");
  assert.equal(body.success, false);
  assert.equal(body.release.status, "BLOCKED");
});

test("exact JIT execution authenticates, pins the digest, and reports only validator behavior", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  const solved = solveUniversally({
    title: "Synthetic JIT execution test",
    description: "This synthetic test checks only the generated validator contract and does not contact customer systems.",
    tenantId: "tenant:synthetic-jit",
    fixtureClass: "SYNTHETIC",
  });
  const source = solved.jitArtifact.source;
  const digest = solved.jitArtifact.sha256;
  const tenantId = "tenant:synthetic-jit";
  const headers = {
    "content-type": "application/json",
    authorization: "Bearer test-execution-token",
    "x-solvex-tenant-id": tenantId,
  };
  const binding = { problemId: solved.problemId, tenantId };
  const endpoint = `${baseUrl}/kinetic/jit/execute`;
  try {
    delete process.env.SOLVEX_EXECUTION_TOKEN;
    const unconfigured = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ ...binding, source, expectedSha256: digest, record: {} }) });
    assert.equal(unconfigured.status, 503);

    process.env.SOLVEX_EXECUTION_TOKEN = "test-execution-token";
    const mismatch = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ ...binding, source, expectedSha256: "0".repeat(64), record: {} }) });
    assert.equal(mismatch.status, 409);
    assert.equal((await mismatch.json() as Record<string, unknown>).state, "ARTIFACT_DIGEST_MISMATCH");

    const rejected = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ ...binding, source, expectedSha256: digest, record: {} }) });
    const rejectedBody = await rejected.json() as Record<string, any>;
    assert.equal(rejected.status, 200);
    assert.equal(rejectedBody.state, "EXECUTED");
    assert.equal(rejectedBody.testOutcome, "FAIL");
    assert.equal(rejectedBody.artifactSha256, digest);
    assert.equal(rejectedBody.factualVerification, "UNVERIFIED");
    assert.equal(rejectedBody.independentVerification, "UNVERIFIED");
    assert.equal(rejectedBody.productionAuthorized, false);
    assert.equal(rejectedBody.delivery, "BLOCKED");

    const requiredEntities = solved.decomposition.capabilitiesRequired;
    const completeRecord = Object.fromEntries(requiredEntities.map((key: string) => [key, "present"]));
    const accepted = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ ...binding, source, expectedSha256: digest, record: completeRecord }) });
    const acceptedBody = await accepted.json() as Record<string, any>;
    assert.equal(accepted.status, 200);
    assert.equal(acceptedBody.testOutcome, "PASS");
    assert.deepEqual(acceptedBody.missing, []);
    assert.equal(acceptedBody.artifactSha256, digest);
    assert.equal(acceptedBody.executionBoundary, "IN_PROCESS_RESTRICTED_TEMPLATE_VM");
    assert.equal(acceptedBody.productionAuthorized, false);
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("JIT source readback requires service authentication and exact tenant ownership", async () => {
  const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;
  const solved = solveUniversally({
    title: "Synthetic tenant-scoped JIT readback",
    description: "Synthetic test only; verify the restricted validator source can be retrieved only by an authenticated service for its owning tenant.",
    tenantId: "tenant:readback-owner",
    fixtureClass: "SYNTHETIC",
  });
  const endpoint = `${baseUrl}/kinetic/jit/artifacts/${solved.problemId}`;
  const headers = { "x-solvex-tenant-id": "tenant:readback-owner" };
  try {
    delete process.env.SOLVEX_EXECUTION_TOKEN;
    const unconfigured = await fetch(endpoint, { headers });
    assert.equal(unconfigured.status, 503);

    process.env.SOLVEX_EXECUTION_TOKEN = "test-readback-token";
    const unauthorized = await fetch(endpoint, { headers });
    assert.equal(unauthorized.status, 401);

    const crossTenant = await fetch(endpoint, {
      headers: { ...headers, authorization: "Bearer test-readback-token", "x-solvex-tenant-id": "tenant:other-customer" },
    });
    assert.equal(crossTenant.status, 404);

    const response = await fetch(endpoint, {
      headers: { ...headers, authorization: "Bearer test-readback-token" },
    });
    const body = await response.json() as Record<string, any>;
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(body.contract, "SOLVEX_JIT_SOURCE_READBACK_V1");
    assert.equal(body.problemId, solved.problemId);
    assert.equal(body.jobId, solved.jobId);
    assert.equal(body.tenantId, "tenant:readback-owner");
    assert.equal(body.artifactKind, "JIT_VALIDATOR_SOURCE");
    assert.equal(body.contentType, "text/javascript");
    assert.equal(body.source, solved.jitArtifact.source);
    assert.equal(body.artifactSha256, solved.jitArtifact.sha256);
    assert.equal(body.executionScope, "RESTRICTED_VALIDATOR_ONLY");
    assert.equal(body.factualVerification, "UNVERIFIED");
    assert.equal(body.productionAuthorized, false);
    assert.equal(body.delivery, "SANDBOX_REVIEW_ONLY");
    assert.equal(body.persistence, "PROCESS_MEMORY_NOT_NEON");
  } finally {
    if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  }
});

test("dedicated enterprise worker token authorizes execute and tenant-bound artifact readback", async () => {
  const previousExecution = process.env.SOLVEX_EXECUTION_TOKEN;
  const previousWorker = process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
  delete process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = "worker-service-test-token-at-least-32-bytes";
  try {
    const headers = {
      authorization: "Bearer worker-service-test-token-at-least-32-bytes",
      "content-type": "application/json",
      "x-solvex-tenant-id": "tenant:worker-route-test",
    };
    const response = await fetch(`${baseUrl}/kinetic/internal/execute`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Enterprise late-invoice cash-flow pressure",
        description: "B2B suppliers report customers paying after invoice due dates. Develop an operational proposal to reduce working-capital volatility without assuming public funding, tax transfers, or guaranteed collection outcomes.",
        category: "b2b-cash-flow",
        tenantId: "tenant:worker-route-test",
      }),
    });
    const body = await response.json() as Record<string, any>;
    assert.ok(response.status === 200 || response.status === 409);
    if (response.status === 409) {
      assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
      assert.equal(body.paradoxExecution?.status, "PARADOX_EXECUTION_FAILED");
      assert.equal(body.solutionGenerated, false);
      assert.equal(body.jitGenerated, false);
      assert.equal(body.releaseAuthorized, false);
    } else {
      assert.equal(body.success, true);
      assert.equal(body.status, "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED");
      assert.equal(body.verification?.status, "NOT_VERIFIED");
      assert.match(String(body.universalEngine?.jitArtifactSha256 ?? ""), /^[a-f0-9]{64}$/);
    }
    // Exercise private readback with a same-process synthetic receipt even when
    // the live problem is correctly blocked before candidate synthesis.
    const synthetic = solveUniversally({
      title: "Synthetic worker artifact readback",
      description: "Synthetic receipt for testing tenant-bound private JIT readback only.",
      tenantId: "tenant:worker-route-test",
      fixtureClass: "SYNTHETIC",
    });
    const artifact = await fetch(`${baseUrl}/kinetic/jit/artifacts/${synthetic.problemId}`, {
      headers: {
        authorization: "Bearer worker-service-test-token-at-least-32-bytes",
        "x-solvex-tenant-id": "tenant:worker-route-test",
      },
    });
    const artifactBody = await artifact.json() as Record<string, any>;
    assert.equal(artifact.status, 200);
    assert.equal(artifactBody.tenantId, "tenant:worker-route-test");
    assert.equal(artifactBody.artifactSha256, synthetic.jitArtifact.sha256);
    assert.equal(artifactBody.delivery, "SANDBOX_REVIEW_ONLY");
    assert.equal(artifactBody.productionAuthorized, false);
    const requiredEntities = synthetic.decomposition.capabilitiesRequired as string[];
    const completeRecord = Object.fromEntries(requiredEntities.map(key => [key, "worker-probe"]));
    const workerExecution = await fetch(`${baseUrl}/kinetic/jit/execute`, {
      method: "POST",
      headers: {
        authorization: "Bearer worker-service-test-token-at-least-32-bytes",
        "content-type": "application/json",
        "x-solvex-tenant-id": "tenant:worker-route-test",
      },
      body: JSON.stringify({
        problemId: synthetic.problemId,
        tenantId: "tenant:worker-route-test",
        source: artifactBody.source,
        expectedSha256: artifactBody.artifactSha256,
        record: completeRecord,
      }),
    });
    const workerExecutionBody = await workerExecution.json() as Record<string, any>;
    assert.equal(workerExecution.status, 200);
    assert.equal(workerExecutionBody.state, "EXECUTED");
    assert.equal(workerExecutionBody.testOutcome, "PASS");
    assert.equal(workerExecutionBody.problemId, synthetic.problemId);
    assert.equal(workerExecutionBody.tenantId, "tenant:worker-route-test");
    assert.equal(workerExecutionBody.artifactSha256, artifactBody.artifactSha256);
    assert.equal(workerExecutionBody.productionAuthorized, false);
    assert.equal(workerExecutionBody.delivery, "BLOCKED");

    const crossTenantExecution = await fetch(`${baseUrl}/kinetic/jit/execute`, {
      method: "POST",
      headers: {
        authorization: "Bearer worker-service-test-token-at-least-32-bytes",
        "content-type": "application/json",
        "x-solvex-tenant-id": "tenant:other-customer",
      },
      body: JSON.stringify({
        problemId: synthetic.problemId,
        tenantId: "tenant:other-customer",
        source: artifactBody.source,
        expectedSha256: artifactBody.artifactSha256,
        record: completeRecord,
      }),
    });
    assert.equal(crossTenantExecution.status, 404, "worker token must not execute another tenant's stored artifact");
    const publicExecution = await fetch(`${baseUrl}/kinetic/execute`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Enterprise late-invoice cash-flow pressure",
        description: "B2B suppliers report customers paying after invoice due dates. Develop an operational proposal to reduce working-capital volatility without assuming public funding, tax transfers, or guaranteed collection outcomes.",
        category: "b2b-cash-flow",
        tenantId: "tenant:worker-route-test",
      }),
    });
    assert.equal(publicExecution.status, 503, "worker token must be scoped to the internal service endpoint, not public execution");
  } finally {
    if (previousExecution === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousExecution;
    if (previousWorker === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
    else process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = previousWorker;
  }
});

test("health endpoint reports the standalone Kinetic service", async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "solvex-kinetic",
    paymentsEnabled: false,
    buildCommit: process.env.RENDER_GIT_COMMIT ?? null,
  });
});

test("readiness does not claim disconnected proof or evidence engines", async () => {
  const response = await fetch(`${baseUrl}/readyz`);
  const body = await response.json() as Record<string, unknown>;
  assert.equal(response.status, 200);
  assert.equal(body.synthesis, "available");
  assert.equal(body.independentEvidence, "local_structural_assessment_only_not_factual_verification");
  assert.equal(body.formalProof, "not_connected");
  assert.equal(body.externalModelProviders, "disabled");
});

test("Render Kinetic service mounts the enterprise control plane and fails closed without its DB", async () => {
  const previousDatabase = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  const previousWorker = process.env.SOLVEX_ENTERPRISE_WORKER_URL;
  delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  delete process.env.SOLVEX_ENTERPRISE_WORKER_URL;
  try {
    const response = await fetch(`${baseUrl}/api/enterprise/readyz`);
    const body = await response.json() as Record<string, any>;
    assert.equal(response.status, 503);
    assert.equal(body.status, "not_ready");
    assert.equal(body.reason, "credential_missing");
    assert.equal(body.database.connected, false);
    assert.equal(body.worker.status, "BLOCKED");
    assert.equal(body.worker.state, "WORKER_URL_NOT_CONFIGURED");
    assert.deepEqual(body.worker.missing, ["SOLVEX_ENTERPRISE_WORKER_URL"]);
    assert.equal(body.publication, "NOT_AUTHORIZED");
    assert.equal(body.payments_enabled, false);
  } finally {
    if (previousDatabase === undefined) delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    else process.env.SOLVEX_ENTERPRISE_DATABASE_URL = previousDatabase;
    if (previousWorker === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_URL;
    else process.env.SOLVEX_ENTERPRISE_WORKER_URL = previousWorker;
  }
});

test("public Kinetic solve rejects anonymous callers before running the engine", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Anonymous problem",
      description: "This request must not execute without a signed tenant identity.",
      tenantId: "tenant:attacker",
    }),
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).state, "AUTHENTICATED_TENANT_REQUIRED");
});

test("Kinetic rejects incomplete problem intake", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:kinetic-solve-test" },
    body: JSON.stringify({ title: "Late deliveries" }),
  });
  assert.equal(response.status, 400);
});

test("Crystal Clear manifest is deterministic and detects content tampering", () => {
  const input = {
    problem: { title: "Late invoices", description: "Customers pay after due dates.", category: "b2b-cash-flow" },
    solution: { directive: "Test candidate", confidence: 50 },
    createdAt: "2026-12-02T19:57:00.000Z",
  };
  const first = createCrystalClearManifest(input);
  const second = createCrystalClearManifest(input);
  assert.equal(first.manifestDigest, second.manifestDigest);
  assert.equal(verifyCrystalClearManifest(first), true);
  assert.equal(first.integrity.status, "HASHED_NOT_SIGNED");
  assert.equal(first.immutability.status, "NOT_ESTABLISHED");
  assert.equal(first.distribution.authorized, false);
  assert.equal(first.distribution.status, "BLOCKED");
  const tampered = { ...first, solutionDigest: "0".repeat(64) };
  assert.equal(verifyCrystalClearManifest(tampered), false);
});

test("Kinetic synthesizes after bounded source-backed execution and keeps release blocked", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:kinetic-solve-test" },
    body: JSON.stringify({
      title: "Enterprise late-invoice cash-flow pressure",
      tenantId: "tenant:attacker",
      description: "B2B suppliers report customers paying after invoice due dates. Develop an operational proposal to reduce working-capital volatility without assuming public funding, tax transfers, or guaranteed collection outcomes.",
      category: "b2b-cash-flow",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
  assert.ok(body.paradoxExecution.activatedParadoxIds.length > 0);
  assert.deepEqual(body.paradoxExecution.executedNodeIds, ["DN-48"]);
  assert.equal(body.paradoxExecution.executorCallCount, body.paradoxExecution.activatedParadoxIds.length);
  assert.equal(body.solution?.kind, "UNIVERSAL_CANDIDATE");
  assert.equal(body.verification?.status, "NOT_VERIFIED");
  assert.equal(body.crystalClear?.distribution?.status, "BLOCKED");
  assert.equal(body.crystalClear?.distribution?.authorized, false);
  assert.equal(body.paradoxExecution.releaseAuthorization, "BLOCKED");
  assert.equal(body.tetherNetwork?.brain?.canonical_nodes, 54);
  assert.equal(body.paradoxEater?.schemaVersion, "SOLVEX_PARADOX_EATER_INTAKE_V1");
});

test("customer-provided problem without a completed source-backed pathway is blocked before synthesis", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:kinetic-solve-test" },
    body: JSON.stringify({
      title: "Customer-provided operational dependency problem",
      description: "The customer reports an operational dependency problem with incomplete evidence, uncertain impacts and unresolved recovery options. Preserve unknowns, identify evidence gaps and propose a reversible test. Do not invent facts or execute production changes.",
      category: "customer-provided-category",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 409);
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.ok(body.paradoxExecution.activatedParadoxIds.length === 0 || body.paradoxExecution.failedParadoxIds.length > 0);
});

test("Linear A competing readings remain isolated and unresolved without branch-specific evidence", () => {
  const network = runTetherNetwork(
    { title: "Linear A HT 117a transcription conflict", description: "Two readings disagree at the same sign position.", category: "linear-a-contradiction-baseline" },
    [
      { id: "claim-a", label: "SigLA reading", statement: "te-*56-re", evidenceTokens: ["AB004", "AB056", "AB027"], provenance: "SigLA word-list layer", evidenceUnit: "HT-117a-position-2", disputedFeature: "sign-2" },
      { id: "claim-b", label: "Glyph-by-glyph reading", statement: "te-ja-re", evidenceTokens: ["AB004", "AB057", "AB027"], provenance: "lineara.eu glyph-by-glyph layer", evidenceUnit: "HT-117a-position-2", disputedFeature: "sign-2" }
    ]
  );
  const analysis = network.hypothesis_analysis as any;
  assert.equal(analysis.schemaVersion, "SOLVEX_HYPOTHESIS_BRANCHES_V1");
  assert.equal(analysis.conflictDetected, true);
  assert.equal(analysis.adjudication, "UNRESOLVED");
  assert.deepEqual(analysis.sharedEvidenceTokens, ["ab004", "ab027"]);
  assert.deepEqual(analysis.hypotheses.map((h: any) => h.discriminatingEvidenceTokens), [["ab056"], ["ab057"]]);
  assert.equal(analysis.hypotheses[0].branchSpecificParadoxMatchCount, 0);
  assert.equal(analysis.hypotheses[1].branchSpecificParadoxMatchCount, 0);
  assert.equal(analysis.hypotheses[0].branchSpecificActivation.status, "NO_BRANCH_SPECIFIC_PARADOX_MATCH");
  assert.equal(analysis.hypotheses[1].branchSpecificActivation.status, "NO_BRANCH_SPECIFIC_PARADOX_MATCH");
  assert.equal(network.execution_trace.events.filter((event: any) => event.kind === "HYPOTHESIS_BRANCH_COMPARISON").length, 2);
  assert.ok(network.execution_trace.events.some((event: any) => event.kind === "HYPOTHESIS_BRANCH_COMPARISON" && event.destination === "claim-a" && event.trigger_evidence.includes("ab056")));
  assert.ok(network.execution_trace.events.some((event: any) => event.kind === "HYPOTHESIS_BRANCH_COMPARISON" && event.destination === "claim-b" && event.trigger_evidence.includes("ab057")));
  assert.match(analysis.proofBoundary, /not evidence that a sign reading is correct/i);
  const heuristic = resolveHeuristic({ category: "linear-a-contradiction-baseline", entropy: 0, ageMs: 0, title: "Linear A HT 117a — unresolved contradiction between two transcription layers. Preserve both source readings and their exact sign sequences at the same disputed position. Do not select or translate either one. Source claim A: te-*56-re, sign sequence AB004 AB056 AB027. Source claim B: te-ja-re, sign sequence AB004 AB057 AB027. The documenting source leaves this unresolved; separate observed source facts from routing signals and unknowns." });
  assert.equal(heuristic.solutionType, "SOVEREIGN_HOLD");
  assert.equal(heuristic.primaryKey, undefined);
});


test("Transparency-Privacy competing requirements remain unresolved and use domain-neutral adjudication", () => {
  const network = runTetherNetwork(
    {
      title: "Transparency and privacy requirements conflict",
      description: "Organizations need auditable decisions while minimizing unnecessary disclosure of personal and confidential information.",
      category: "governance",
    },
    [
      { id: "accountability", label: "Accountability requirement", statement: "Decisions must be independently auditable.", evidenceTokens: ["auditability", "visibility", "accountability"], provenance: "user-supplied problem framing", evidenceUnit: "transparency-privacy-requirement", disputedFeature: "visibility-boundary" },
      { id: "confidentiality", label: "Confidentiality requirement", statement: "Personal and confidential information must not be unnecessarily disclosed.", evidenceTokens: ["confidentiality", "visibility", "data-minimization"], provenance: "user-supplied problem framing", evidenceUnit: "transparency-privacy-requirement", disputedFeature: "visibility-boundary" },
    ]
  );
  const analysis = network.hypothesis_analysis as any;
  assert.equal(network.corpus.considered, 120);
  assert.equal(analysis.conflictDetected, true);
  assert.equal(analysis.adjudication, "UNRESOLVED");
  assert.match(analysis.adjudicationReason, /domain-specific evidence model/i);
  assert.doesNotMatch(analysis.adjudicationReason, /palaeographic|Linear A|decipherment/i);
  assert.equal(network.proof_boundary.status, "NOT_PERFORMED_BY_TETHER_ROUTER");
});

// Customer intake executes one explicit DN-48 bounded model-check event per activated paradox.
// Lexical node activations remain observations only; they never reach the unrestricted executor.
test("Paradox Eater intake executes the bounded customer path and keeps verification and release blocked", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:kinetic-solve-test" },
    body: JSON.stringify({
      title: "Russell self-reference set theory contradiction",
      description: "Analyze the set of all sets that are not members of themselves and the resulting logical contradiction.",
      category: "SET_THEORY",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
  assert.ok(body.paradoxExecution.activatedParadoxIds.length > 0);
  assert.deepEqual(body.paradoxExecution.executedNodeIds, ["DN-48"]);
  assert.equal(body.paradoxExecution.executorCallCount, body.paradoxExecution.activatedParadoxIds.length);
  assert.equal(body.solution?.kind, "UNIVERSAL_CANDIDATE");
  assert.equal(body.verification?.status, "NOT_VERIFIED");
  assert.equal(body.crystalClear?.distribution?.status, "BLOCKED");
  assert.equal(body.crystalClear?.distribution?.authorized, false);
  assert.equal(body.paradoxExecution.releaseAuthorization, "BLOCKED");
});
test("customer Kinetic solve persists its real Paradox-to-Tether run as a withheld Learning Bubble", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "kinetic-learning-bubble-http-"));
  const previous = process.env.DAISY_LEARNING_BUBBLE_DIR;
  const tenantId = "tenant:kinetic-learning-capture";
  process.env.DAISY_LEARNING_BUBBLE_DIR = root;
  try {
    const response = await fetch(`${baseUrl}/kinetic/solve`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-solvex-test-tenant-id": tenantId },
      body: JSON.stringify({
        title: "Enterprise late-invoice cash-flow pressure",
        description: "B2B suppliers report customers paying after invoice due dates. Develop an operational proposal to reduce working-capital volatility without assuming public funding, tax transfers, or guaranteed collection outcomes.",
        category: "b2b-cash-flow",
      }),
    });
    const body = await response.json() as Record<string, any>;
    assert.equal(response.status, 200);
    assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
    assert.equal(body.learningBubbleCapture.status, "PERSISTED_WITHHELD");
    assert.equal(body.learningBubbleCapture.persisted, true);
    assert.equal(body.learningBubbleCapture.trainingEligibility, "INELIGIBLE");
    assert.ok(body.learningBubbleCapture.paradoxCount > 0);
    assert.ok(body.learningBubbleCapture.nodeCount > 0);
    assert.ok(body.learningBubbleCapture.tetherEventCount > 0);
    assert.equal(body.verification.status, "NOT_VERIFIED");
    assert.equal(body.crystalClear.distribution.status, "BLOCKED");

    const tenantPartition = createHash("sha256").update(tenantId).digest("hex");
    const records = new FileLearningBubbleStore(path.join(root, tenantPartition)).list();
    assert.equal(records.length, 1);
    assert.equal(records[0].verification, "UNREVIEWED");
    assert.equal(records[0].license_status, "UNKNOWN");
    assert.equal(records[0].training_eligibility, "INELIGIBLE");
    const captured = JSON.parse(records[0].content);
    assert.equal(captured.paradoxCorpus.composition.dfrl, 88);
    assert.equal(captured.paradoxCorpus.composition.dh, 32);
    assert.ok(captured.tetherEvents.length > 0);
    assert.equal(captured.semantics, "CAPTURED_CANDIDATE_ONLY; ROUTING_AND_SANDBOX_RESULTS_ARE_NOT_INDEPENDENT_PROOF");
  } finally {
    if (previous === undefined) delete process.env.DAISY_LEARNING_BUBBLE_DIR;
    else process.env.DAISY_LEARNING_BUBBLE_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test("universal problem intake persists a tenant-bound withheld Learning Bubble", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "kinetic-problems-learning-bubble-"));
  const previous = process.env.DAISY_LEARNING_BUBBLE_DIR;
  const tenantId = "tenant:universal-learning-capture";
  process.env.DAISY_LEARNING_BUBBLE_DIR = root;
  try {
    const response = await fetch(`${baseUrl}/kinetic/problems`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-solvex-test-tenant-id": tenantId },
      body: JSON.stringify({
        tenantId: "tenant:attacker",
        title: "Russell self-reference set theory contradiction",
        description: "Analyze the set of all sets that are not members of themselves and the resulting logical contradiction.",
        category: "SET_THEORY",
      }),
    });
    const body = await response.json() as Record<string, any>;
    assert.equal(response.status, 200);
    assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_COMPLETE");
    assert.equal(body.learningBubbleCapture.status, "PERSISTED_WITHHELD");
    assert.equal(body.learningBubbleCapture.trainingEligibility, "INELIGIBLE");
    assert.equal(body.learningBubbleCapture.persisted, true);
    const tenantPartition = createHash("sha256").update(tenantId).digest("hex");
    const records = new FileLearningBubbleStore(path.join(root, tenantPartition)).list();
    assert.equal(records.length, 1);
    assert.equal(records[0].source.source_id, body.problemId);
    assert.equal(records[0].verification, "UNREVIEWED");
    assert.equal(records[0].training_eligibility, "INELIGIBLE");
  } finally {
    if (previous === undefined) delete process.env.DAISY_LEARNING_BUBBLE_DIR;
    else process.env.DAISY_LEARNING_BUBBLE_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test("Tether Bubble considers 120 paradoxes and propagates relevant activations across the 54-node brain", () => {
  const network = runTetherNetwork({
    title: "Russell self-reference set theory contradiction",
    description: "Analyze the set of all sets that are not members of themselves and the resulting logical contradiction.",
    category: "SET_THEORY",
  });
  assert.equal(network.corpus.considered, 120);
  assert.deepEqual(network.corpus.composition, { dfrl: 88, dh: 32 });
  assert.equal(network.brain.canonical_nodes, 54);
  assert.ok(network.corpus.activated > 0);
  assert.ok(network.brain.activated_nodes > 0);
  assert.ok(network.tether_bubble.event_links > 0);
  const safeIntakeEvents = network.tether_bubble.events.filter((event: any) => event.relation === "customer-intake bounded deterministic execution");
  assert.equal(safeIntakeEvents.length, network.corpus.activated);
  assert.ok(safeIntakeEvents.every((event: any) => event.to === "DN-48" && event.activation_basis === "CUSTOMER_INTAKE_SAFE_EXECUTION_PATH"));
  assert.equal(network.tether_bubble.topology, "RUNTIME_DERIVED_ACTIVATION_EVENTS_NOT_CANONICAL_MANIFEST");
  assert.equal(network.execution_trace.schema_version, "SOLVEX_TETHER_TRACE_V1");
  assert.ok(network.execution_trace.event_count > network.tether_bubble.event_links);
  assert.ok(network.execution_trace.events.some((event: any) => event.kind === "PARADOX_ACTIVATION" && event.trigger_evidence.length > 0));
  assert.ok(network.execution_trace.events.some((event: any) => event.kind === "NODE_RECEIVE_AND_AGGREGATE" && event.state_after.activation_score > event.state_before.activation_score));
  assert.match(network.execution_trace.semantics, /NOT A TRANSCRIPT OF NODE THOUGHTS/);
  assert.equal(network.proof_boundary.status, "NOT_PERFORMED_BY_TETHER_ROUTER");
});


test("enterprise system-worded problem blocks before synthesis when source-backed events fail", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:kinetic-solve-test" },
    body: JSON.stringify({
      title: "Customer enterprise system integration",
      description: "Enterprise client is blocking a $150,000/year contract. The supplied baseline estimates $50,000 internal development cost and a six-week integration bottleneck. Deliver a serverless JIT middleware REST API connector with bidirectional schema mapping and a payload verification sandbox.",
      category: "B2B enterprise integration",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 409);
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(body.paradoxExecution.releaseAuthorization, "BLOCKED");
});

test("a named enterprise integration is not given a hardcoded adapter", () => {
  const problem = {
    title: "Customer enterprise system integration",
    description: "A legacy enterprise system requires a bidirectional connector with versioned schema mapping, business-record payload validation, delivery acknowledgement, idempotency, retries, timeout handling and recovery.",
    category: "B2B enterprise integration",
  };
  const network = runTetherNetwork(problem);
  assert.equal(network.domain_adapter, null);
  assert.equal(network.corpus.considered, 120);
  assert.deepEqual(network.corpus.composition, { dfrl: 88, dh: 32 });
  assert.equal(network.paradox_activations.some((item: any) => item.activation_basis === "EXPLICIT_DOMAIN_ADAPTER"), false);
  assert.equal(network.proof_boundary.status, "NOT_PERFORMED_BY_TETHER_ROUTER");

  const unrelated = runTetherNetwork({
    title: "Generic enterprise software project",
    description: "A company wants to modernize its internal reporting workflow.",
    category: "B2B enterprise integration",
  });
  assert.equal(unrelated.domain_adapter, null);
  assert.equal(unrelated.paradox_activations.some((item: any) => item.activation_basis === "EXPLICIT_DOMAIN_ADAPTER"), false);
});


test("customer proof terminal rejects anonymous submissions before running the engine", async () => {
  const response = await fetch(`${baseUrl}/kinetic/proof-terminal`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Anonymous problem",
      description: "This must not execute under an unverified tenant identity.",
      tenantId: "tenant:attacker",
    }),
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).state, "AUTHENTICATED_TENANT_REQUIRED");
});

test("Crystal Clear proof terminal blocks before synthesis when source-backed pathways fail", async () => {
  const response = await fetch(`${baseUrl}/kinetic/proof-terminal`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:proof-terminal-test" },
    body: JSON.stringify({
      title: "Customer enterprise system integration",
      description: "Enterprise client is blocking a contract. Deliver a connector design. Do not contact the live systems.",
      category: "B2B enterprise integration",
      tenantId: "tenant:attacker",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 409);
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(body.paradoxEater?.schemaVersion, "SOLVEX_PARADOX_EATER_INTAKE_V1");
});

test("customer workspace does not expose purchase or JIT email delivery before proof approval", async () => {
  const page = await fetch(`${baseUrl}/customer`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type")?.includes("html"), true);
  assert.match(html, /Customer workspace/);
  assert.match(html, /Run candidate sandbox checks/);
  assert.match(html, /JIT delivery.*BLOCKED/i);
  assert.match(html, /Sign in to your SOLVEX tenant before submitting a problem/);
  assert.match(html, /\/api\/login\?returnTo=\/customer/);
  assert.match(html, /Sign in to your SOLVEX tenant before submitting a problem/);
  assert.equal(/purchase\\s*[—-]\\s*email/i.test(html), false);
  assert.equal(/email me the JIT/i.test(html), false);

  const response = await fetch(`${baseUrl}/kinetic/jit-email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "buyer@example.com",
      title: "Late invoice handling",
      description: "Customers pay after the invoice due date. Propose an operating procedure. Do not contact any live system.",
      category: "customer",
    }),
  });
  const body = await response.json() as Record<string, unknown>;
  assert.equal(response.status, 409);
  assert.equal(body.delivery, "PROOF_REQUIRED");
  assert.equal(body.purchase, "NOT_A_PAID_SALE");
  assert.equal(body.paymentsEnabled, false);
  assert.equal(body.productionAuthorized, false);
  assert.equal(body.jitSha256, null);
  assert.match(String(body.reason), /independently assessed/i);
});

test("54 logical Tether nodes synchronize through one bounded physical worker", async () => {
  initializeWorkerPool();
  assert.equal(getWorkerStatus().length, 54);
  assert.equal(getWorkerStatus().every((node) => node.status === "ACTIVE"), true);
  assert.equal(getPhysicalNodeCount(), 1);

  const receipt = await triggerConsensusProbe("kinetic-54-logical-node-regression");
  assert.equal(receipt.state, "SYNCHRONIZED");
  assert.equal(receipt.workerPoolSize, 54);
  assert.equal(receipt.activeNodes, 54);
  assert.equal(receipt.respondents, 54);
  assert.equal(receipt.quorumRequired, 28);
  assert.equal(receipt.semanticProof, false);
  assert.equal(receipt.factualVerification, "UNVERIFIED");
  assert.equal(receipt.releaseAuthorization, "BLOCKED");
});


test("Tether Bubble preserves Kinetic resolver-selected paradox IDs", () => {
  const network = runTetherNetwork(
    { title: "generic problem", description: "No lexical match is required after the resolver selected these exact corpus keys.", category: "general" },
    [],
    ["DH-P-027", "DFRL-P-006"],
  );
  const resolverActivations = network.paradox_activations
    .filter((item: any) => item.activation_basis === "KINETIC_RESOLVER_KEY")
    .map((item: any) => item.id)
    .sort();
  assert.deepEqual(resolverActivations, ["DFRL-P-006", "DH-P-027"]);
  assert.equal(network.corpus.activated, 2);
});

test("private JIT readback hides cross-tenant artifacts behind the same not-found response", async () => {
  const previousExecution = process.env.SOLVEX_EXECUTION_TOKEN;
  const previousWorker = process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
  delete process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = "worker-service-test-token-at-least-32-bytes";
  try {
    const synthetic = solveUniversally({
      title: "Tenant isolation synthetic JIT receipt",
      description: "Synthetic receipt used only to test tenant-bound private artifact readback.",
      tenantId: "tenant:readback-owner",
      fixtureClass: "SYNTHETIC",
    });
    const owner = await fetch(`${baseUrl}/kinetic/jit/artifacts/${synthetic.problemId}`, {
      headers: {
        authorization: "Bearer worker-service-test-token-at-least-32-bytes",
        "x-solvex-tenant-id": "tenant:readback-owner",
      },
    });
    assert.equal(owner.status, 200);

    const crossTenant = await fetch(`${baseUrl}/kinetic/jit/artifacts/${synthetic.problemId}`, {
      headers: {
        authorization: "Bearer worker-service-test-token-at-least-32-bytes",
        "x-solvex-tenant-id": "tenant:other-tenant",
      },
    });
    const missing = await fetch(`${baseUrl}/kinetic/jit/artifacts/PRB-000000000000000000000000`, {
      headers: {
        authorization: "Bearer worker-service-test-token-at-least-32-bytes",
        "x-solvex-tenant-id": "tenant:other-tenant",
      },
    });
    assert.equal(crossTenant.status, 404);
    assert.equal(missing.status, 404);
    assert.deepEqual(await crossTenant.json(), await missing.json());
  } finally {
    if (previousExecution === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previousExecution;
    if (previousWorker === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN;
    else process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = previousWorker;
  }
});


test("Kinetic JSON parser accepts a bounded request above the default 1 MiB Express limit", async () => {
  const payload = JSON.stringify({ boundedProbe: "x".repeat(1_100_000) });
  const response = await fetch(`${baseUrl}/kinetic/universal-connector/preview`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
  });
  assert.notEqual(response.status, 413, "the bounded 1.1 MiB body must pass the parser");
  assert.ok([400, 401, 503].includes(response.status), `unexpected response status: ${response.status}`);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { app, shouldRunB2bBootExecution } from "./kinetic-server";
import { createCrystalClearManifest, verifyCrystalClearManifest } from "./lib/crystal-clear-gate";
import { kernelStatus, resolveHeuristic } from "./lib/heuristic-kernel";
import { runTetherNetwork } from "./lib/tether-network";
import { getPhysicalNodeCount, getWorkerStatus, initializeWorkerPool, shutdownWorkerPool, triggerConsensusProbe } from "./lib/workers";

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
  assert.match(unmatched.directive, /explicit domain adapter/i);
});

test("health endpoint reports the standalone Kinetic service", async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "solvex-kinetic",
    paymentsEnabled: false,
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
    assert.equal(body.worker.configured, false);
    assert.equal(body.publication, "NOT_AUTHORIZED");
    assert.equal(body.payments_enabled, false);
  } finally {
    if (previousDatabase === undefined) delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    else process.env.SOLVEX_ENTERPRISE_DATABASE_URL = previousDatabase;
    if (previousWorker === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_URL;
    else process.env.SOLVEX_ENTERPRISE_WORKER_URL = previousWorker;
  }
});

test("Kinetic rejects incomplete problem intake", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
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

test("Kinetic refuses candidate synthesis when activated invoice paradoxes do not complete their pathways", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Enterprise late-invoice cash-flow pressure",
      description: "B2B suppliers report customers paying after invoice due dates. Develop an operational proposal to reduce working-capital volatility without assuming public funding, tax transfers, or guaranteed collection outcomes.",
      category: "b2b-cash-flow",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 409);
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.ok(body.paradoxExecution.activatedParadoxIds.length > 0);
  assert.ok(body.paradoxExecution.executedParadoxIds.length === 0 || body.paradoxExecution.failedParadoxIds.length > 0);
});

test("third-party supply-chain candidate is withheld when its activated pathways do not complete", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Enterprise third-party and software supply-chain cyber-risk blind spot",
      description: "Large organizations depend on suppliers, subcontractors, cloud services and software vendors. Build an evidence-led supplier dependency graph, qualify evidence freshness and provenance, identify shared-provider concentration, map verified incidents to affected business services, and test recovery and exit options. Missing fourth-party edges must remain UNKNOWN. No supplier scanning, accusation, blocking, contract termination or production change.",
      category: "b2b-third-party-cyber-risk-and-operational-resilience"
    })
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 409);
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
  assert.equal(body.paradoxExecution.activatedParadoxIds.length, 0);
  assert.equal(body.paradoxExecution.executedParadoxIds.length, 0);
  assert.equal(body.solutionGenerated, false);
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

test("Paradox Eater intake exposes partial execution and blocks synthesis when any activated pathway fails", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(JSON.parse(await readFile(
      new URL("../../../sandbox/fixtures/kinetic-b2b-candidate-2026-12-03.json", import.meta.url),
      "utf8",
    )).problem),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 409);
  assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
  assert.equal(body.paradoxEater?.paradoxCorpus?.considered, 120);
  assert.equal(body.paradoxEater?.nodeTopology?.canonical, 54);
  assert.ok(body.paradoxExecution.activatedParadoxIds.length > 0);
  assert.ok(body.paradoxExecution.executedParadoxIds.length > 0);
  assert.ok(body.paradoxExecution.failedParadoxIds.length > 0);
  assert.equal(body.solutionGenerated, false);
  assert.equal(body.jitGenerated, false);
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
  assert.equal(network.tether_bubble.topology, "RUNTIME_DERIVED_ACTIVATION_EVENTS_NOT_CANONICAL_MANIFEST");
  assert.equal(network.execution_trace.schema_version, "SOLVEX_TETHER_TRACE_V1");
  assert.ok(network.execution_trace.event_count > network.tether_bubble.event_links);
  assert.ok(network.execution_trace.events.some((event: any) => event.kind === "PARADOX_ACTIVATION" && event.trigger_evidence.length > 0));
  assert.ok(network.execution_trace.events.some((event: any) => event.kind === "NODE_RECEIVE_AND_AGGREGATE" && event.state_after.activation_score > event.state_before.activation_score));
  assert.match(network.execution_trace.semantics, /NOT A TRANSCRIPT OF NODE THOUGHTS/);
  assert.equal(network.proof_boundary.status, "NOT_PERFORMED_BY_TETHER_ROUTER");
});


test("Kinetic generates the SAP On-Prem to SaaS JIT solution and keeps release blocked", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "SAP On-Prem to vendor SaaS bidirectional integration",
      description: "Enterprise client is blocking a $150,000/year contract. The supplied baseline estimates $50,000 internal development cost and a six-week integration bottleneck. Deliver a serverless JIT middleware REST API connector with bidirectional schema mapping and a payload verification sandbox.",
      category: "B2B Enterprise SaaS",
    }),
  });
  const body = await response.json() as Record<string, any>;
  if (response.status !== 200) throw new Error(`Expected paradox execution success, received ${response.status}: ${JSON.stringify(body)}`);
  assert.equal(body.success, true);
  assert.equal(body.solution?.solutionKind, "B2B_SAP_ON_PREM_SAAS_BIDIRECTIONAL_CONNECTOR");
  assert.equal(body.paradoxExecution?.status, "PARADOX_EXECUTION_COMPLETE");
  assert.ok(body.paradoxExecution?.activatedParadoxIds.length > 0);
  assert.deepEqual(body.paradoxExecution?.activatedParadoxIds, body.paradoxExecution?.executedParadoxIds);
  assert.ok(body.paradoxExecution?.executedNodeIds.length > 0);
  assert.equal(body.paradoxExecution?.failedParadoxIds.length, 0);
  assert.equal(body.adapterNodeExecution?.basis, "EXPLICIT_DOMAIN_ADAPTER");
  assert.equal(body.adapterNodeExecution?.edgeContract, "NOT_A_NEW_TETHER_PATHWAY");
  assert.equal(body.adapterNodeExecution?.verification, "NOT_VERIFIED");
  assert.equal(body.adapterNodeExecution?.releaseAuthorization, "BLOCKED");
  assert.equal(body.tetherSynchronization?.state, "WORKER_POOL_NOT_READY");
  assert.equal(body.tetherSynchronization?.mode, "DETERMINISTIC_WORKER_RESPONSIVENESS_ONLY");
  assert.equal(body.tetherSynchronization?.semanticProof, false);
  assert.equal(body.tetherSynchronization?.factualVerification, "UNVERIFIED");
  assert.equal(body.tetherSynchronization?.releaseAuthorization, "BLOCKED");
  for (const nodeId of ["DN-45", "DN-46", "DN-47", "DN-48"]) {
    assert.equal(body.adapterNodeExecution.executedNodeIds.includes(nodeId), true, nodeId);
  }
  const twoGenerals = body.adapterNodeExecution.nodes.find((node: { nodeId: string }) => node.nodeId === "DN-45");
  assert.equal(twoGenerals?.executed, true);
  assert.equal(twoGenerals?.evidence?.distributed_network_executed, false);
  const gateway = body.adapterNodeExecution.nodes.find((node: { nodeId: string; disposition: string; executed: boolean; evidence?: { http_status?: number } }) => node.nodeId === "DN-54");
  assert.ok(gateway);
  assert.equal(gateway.executed, gateway.disposition === "EXECUTED");
  assert.ok(gateway.disposition === "EXECUTED" || gateway.disposition === "FAILED");
  assert.equal(typeof gateway.evidence?.http_status, "number");
  assert.equal(body.solution?.financialAssessment?.proposedCommercialModel?.firstYearTotalUsd, 45000);
  assert.equal(body.solution?.verificationStatus, "TECHNICAL_SANDBOX_IMPLEMENTED; CUSTOMER_SCHEMAS_AND_LIVE_CONNECTIVITY_NOT_VERIFIED");
  assert.equal(body.verification?.status, "NOT_VERIFIED");
  assert.equal(body.crystalClear?.distribution?.status, "BLOCKED");
  assert.equal(body.crystalClear?.distribution?.authorized, false);
});


test("authenticated SAP connector preview validates payload without external writes", async () => {
  const previous = process.env.SOLVEX_EXECUTION_TOKEN;
  process.env.SOLVEX_EXECUTION_TOKEN = "test-only-kinetic-execution-token";
  try {
    const response = await fetch(`${baseUrl}/kinetic/sap-saas-connector/preview`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer test-only-kinetic-execution-token",
      },
      body: JSON.stringify({
        direction: "SAP_TO_SAAS",
        payload: {
          SalesOrder: "50001234",
          SoldToParty: "100045",
          PurchaseOrderByCustomer: "PO-7788",
          TransactionCurrency: "USD",
          RequestedDeliveryDate: "2026-12-18",
          to_Item: { results: [{ SalesOrderItem: "000010", Material: "MAT-100", RequestedQuantity: 12, RequestedQuantityUnit: "EA", NetAmount: 1499.95 }] },
        },
      }),
    });
    const body = await response.json() as Record<string, any>;
    assert.equal(response.status, 200);
    assert.equal(body.state, "PAYLOAD_VALIDATED");
    assert.match(body.inputSha256, /^[a-f0-9]{64}$/);
    assert.match(body.outputSha256, /^[a-f0-9]{64}$/);
    assert.equal(body.mappedPayload.items[0].lineId, "000010");
    assert.equal(body.externalSystemsContacted, false);
    assert.equal(body.persisted, false);
    assert.equal(body.productionWriteAuthorized, false);
    assert.equal(body.releaseAuthorized, false);
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
    else process.env.SOLVEX_EXECUTION_TOKEN = previous;
  }
});



test("SAP sandbox acceptance is verifiable without production execution authority", async () => {
  const response = await fetch(`${baseUrl}/kinetic/sap-saas-connector/acceptance`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.externalSystemsContacted, false);
  assert.equal(body.persisted, false);
  assert.equal(body.productionWriteAuthorized, false);
  assert.equal(body.releaseAuthorized, false);
  assert.deepEqual(body.cases.map((item: any) => item.id), Array.from({ length: 10 }, (_, index) => String(index + 1)));
  assert.ok(body.cases.every((item: any) => item.passed === true));
});


test("SAP bidirectional integration uses an explicit, auditable domain adapter and propagates only mapped pathways", () => {
  const problem = {
    title: "SAP On-Prem to vendor SaaS bidirectional integration",
    description: "Legacy SAP On-Prem ERP requires a bidirectional connector with versioned schema mapping, sales-order payload validation, delivery acknowledgement, idempotency, retries, timeout handling and recovery.",
    category: "B2B Enterprise SaaS",
  };
  const network = runTetherNetwork(problem);
  assert.equal(network.domain_adapter?.id, "SAP_SAAS_BIDIRECTIONAL_INTEGRATION_V1");
  assert.equal(network.corpus.considered, 120);
  assert.deepEqual(network.corpus.composition, { dfrl: 88, dh: 32 });
  assert.deepEqual(
    network.paradox_activations.filter((item: any) => item.activation_basis === "EXPLICIT_DOMAIN_ADAPTER").map((item: any) => item.id).sort(),
    ["DFRL-P-018", "DFRL-P-019"],
  );
  assert.equal(network.corpus.activated, 2);
  assert.ok(network.brain.activated_node_ids.includes("DN-45"));
  assert.ok(network.brain.activated_node_ids.includes("DN-46"));
  assert.ok(network.brain.activated_node_ids.includes("DN-47"));
  assert.ok(network.brain.activated_node_ids.includes("DN-48"));
  assert.ok(network.brain.activated_node_ids.includes("DN-54"));
  assert.ok(network.tether_bubble.events.some((event: any) => event.from === "DFRL-P-018" && event.to === "DN-45" && event.activation_basis.includes("EXPLICIT_DOMAIN_ADAPTER")));
  assert.ok(network.tether_bubble.events.some((event: any) => event.from === "DFRL-P-019" && event.to === "DN-47" && event.activation_basis.includes("EXPLICIT_DOMAIN_ADAPTER")));
  assert.equal(network.proof_boundary.status, "NOT_PERFORMED_BY_TETHER_ROUTER");

  const unrelated = runTetherNetwork({
    title: "Generic enterprise software project",
    description: "A company wants to modernize its internal reporting workflow.",
    category: "B2B Enterprise SaaS",
  });
  assert.equal(unrelated.domain_adapter, null);
  assert.equal(unrelated.paradox_activations.some((item: any) => item.activation_basis === "EXPLICIT_DOMAIN_ADAPTER"), false);
});


test("Crystal Clear proof terminal executes the SAP adapter node path before sealing", async () => {
  const response = await fetch(`${baseUrl}/kinetic/proof-terminal`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "SAP On-Prem to vendor SaaS bidirectional integration",
      description: "Enterprise client is blocking a $150,000/year contract. The supplied baseline estimates $50,000 internal development cost and a six-week integration bottleneck. Deliver a serverless JIT middleware REST API connector with bidirectional schema mapping and a payload verification sandbox.",
      category: "B2B Enterprise SaaS",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.contract, "SOLVEX_CUSTOMER_PROOF_TERMINAL_V1");
  assert.equal(body.adapterNodeExecution?.contract, "SOLVEX_DECLARED_NODE_EXECUTION_V1");
  for (const nodeId of ["DN-45", "DN-46", "DN-47", "DN-48", "DN-54"]) {
    assert.equal(body.adapterNodeExecution.executedNodeIds.includes(nodeId), true, nodeId);
  }
  assert.equal(body.adapterNodeExecution.verification, "NOT_VERIFIED");
  assert.equal(body.adapterNodeExecution.releaseAuthorization, "BLOCKED");
  assert.equal(body.independentCustomerProof, false);
  assert.equal(body.productionRelease, "BLOCKED");
  assert.equal(body.purchase, "NOT_A_SALE");
});

test("the customer workspace is the screen, and purchase does not email JIT software without a mailer", async () => {
  const page = await fetch(`${baseUrl}/customer`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type")?.includes("html"), true);
  assert.match(html, /Customer workspace/);
  assert.match(html, /Run the proof terminal/);
  assert.equal(html.includes("88-paradox"), false);
  assert.equal(html.includes("how the brain"), false);

  const previousKey = process.env.AUTH_EMAIL_API_KEY;
  const previousFrom = process.env.AUTH_EMAIL_FROM;
  const previousOrigin = process.env.AUTH_PUBLIC_ORIGIN;
  delete process.env.AUTH_EMAIL_API_KEY;
  delete process.env.AUTH_EMAIL_FROM;
  delete process.env.AUTH_PUBLIC_ORIGIN;
  try {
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
    assert.equal(body.state, "ENGINE_INTEGRITY_FAILURE");
    assert.equal(body.delivery, "BLOCKED");
    assert.equal(body.purchase, "NOT_A_PAID_SALE");
    assert.equal(body.paymentsEnabled, false);
    assert.equal(body.paradoxExecution.status, "PARADOX_EXECUTION_FAILED");
    assert.ok(body.paradoxExecution.activatedParadoxIds.length === 0 || body.paradoxExecution.failedParadoxIds.length > 0);
    assert.equal(JSON.stringify(body).includes("export const"), false);
  } finally {
    if (previousKey === undefined) delete process.env.AUTH_EMAIL_API_KEY;
    else process.env.AUTH_EMAIL_API_KEY = previousKey;
    if (previousFrom === undefined) delete process.env.AUTH_EMAIL_FROM;
    else process.env.AUTH_EMAIL_FROM = previousFrom;
    if (previousOrigin === undefined) delete process.env.AUTH_PUBLIC_ORIGIN;
    else process.env.AUTH_PUBLIC_ORIGIN = previousOrigin;
  }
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

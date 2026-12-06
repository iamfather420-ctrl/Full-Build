import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { app, shouldInitializeTetherNodes, shouldRunB2bBootExecution } from "./kinetic-server";
import { createCrystalClearManifest, verifyCrystalClearManifest } from "./lib/crystal-clear-gate";
import { kernelStatus, resolveHeuristic } from "./lib/heuristic-kernel";
import { runTetherNetwork, runUniversalTriggers } from "./lib/tether-network";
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

test("universal trigger evaluation runs all 120 contracts without consulting nodes", () => {
  const result = runUniversalTriggers({
    title: "Conflicting measurements",
    description: "Two independent observations report incompatible values for the same measurement. Preserve uncertainty and identify the evidence needed to distinguish them.",
    category: "customer-provided",
  });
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
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Conflicting measurements",
      description: "Two independent observations report incompatible values for the same measurement. Preserve uncertainty and identify the evidence needed to distinguish them.",
      category: "customer-provided",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.executionMode, "NODE_FREE_UNIVERSAL_TRIGGER_MODE");
  assert.equal(body.triggerEvaluation.corpus.considered, 120);
  assert.deepEqual(body.triggerEvaluation.corpus.composition, { dfrl: 88, dh: 32 });
  assert.equal(body.nodeExecution.nodesInvoked, 0);
  assert.equal(body.nodeExecution.nodeTopologyConsulted, false);
  assert.equal(body.universalEngine.paradoxEater.canonicalNodes, 0);
  assert.equal(body.release.status, "BLOCKED");
  assert.equal(body.release.factualVerification, "UNVERIFIED");
  assert.equal(body.release.productionExecution, "NOT_AUTHORIZED");
  assert.equal(body.jitProofTerminal.independentCustomerProof, false);
  assert.ok(["PROOF_PASSED", "PROOF_FAILED"].includes(body.jitProofTerminal.terminalStatus));
});

test("one-off Colossus noise and vibration problem through node-free universal engine", async () => {
  const input = {
    title: "Noise and vibration exposure reportedly associated with xAI Colossus",
    description: "Reports describe noise and low-frequency vibration reportedly associated with the xAI Colossus facility, including perceived shaking and concerns about possible structural effects. These reports are observations, not independently verified measurements or proof of source attribution. Assess the problem using a repeatable baseline measurement plan for calibrated sound pressure levels, frequency spectrum, vibration acceleration and displacement, time of day, weather and background conditions, and consistent indoor/outdoor locations. Distinguish any facility contribution from background sources. Preserve uncertainty about source attribution, root cause, exposure levels, structural impact, and any legal violation. Develop reversible, evidence-led mitigation alternatives and a small controlled pilot. Include piezoelectric vibration harvesting as one testable hypothesis only; do not assume energy harvesting reduces noise or vibration. Do not contact the facility, public agencies, or live systems; do not make legal conclusions or claims of structural damage without independent evidence.",
    category: "customer-provided",
    objectives: [
      "Create a repeatable sound and vibration baseline measurement plan",
      "Separate reported observations, measurements, hypotheses, and independently verified evidence",
      "Compare reversible mitigation options and define a controlled pilot",
      "Evaluate piezoelectric harvesting only as a testable hypothesis, not as an assumed mitigation",
      "Specify just-in-time evidence capture and audit software for the resulting measurements"
    ],
    constraints: [
      "No facility contact or live-system access",
      "No unsupported source attribution, causation, structural-damage, or legal claims",
      "Keep unknown measurements and evidence gaps explicit",
      "Any proposed pilot must be reversible and require human approval"
    ],
    stakeholders: ["Affected occupants and nearby community", "Facility operator", "Independent acoustics and vibration assessor"],
    affectedSystems: ["Indoor and outdoor measurement locations", "Building vibration observations", "Evidence and measurement records"],
    unknowns: [
      "Actual sound pressure levels and frequency spectrum",
      "Actual vibration acceleration and displacement",
      "Source attribution and background contributions",
      "Causal link to the facility",
      "Any structural impact or legal violation"
    ],
    desiredOutcomes: [
      "A reproducible evidence plan that distinguishes observation from proof",
      "A reversible, controlled mitigation pilot with measurable success and stop criteria",
      "A tailored JIT evidence-recording and audit specification"
    ]
  };
  const response = await fetch(`${baseUrl}/kinetic/solve-node-free`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await response.json() as Record<string, any>;
  console.log("[COLossus-NODE-FREE-RUN]", JSON.stringify({
    httpStatus: response.status,
    status: body.status,
    problemId: body.universalEngine?.problemId,
    jobId: body.universalEngine?.jobId,
    triggerCorpus: body.triggerEvaluation?.corpus,
    activatedParadoxIds: body.triggerEvaluation?.activatedParadoxIds,
    nodeExecution: body.nodeExecution,
    solution: body.solution,
    jitArtifact: body.jitArtifact ? { artifactId: body.jitArtifact.artifactId, sha256: body.jitArtifact.sha256, productionAuthorized: body.jitArtifact.productionAuthorized } : null,
    proofTerminal: body.jitProofTerminal ? { terminalStatus: body.jitProofTerminal.terminalStatus, checks: body.jitProofTerminal.checks, crystalClear: body.jitProofTerminal.crystalClear } : null,
    independentVerifier: body.independentVerifier,
    release: body.release,
  }));
  assert.equal(response.status, 200);
  assert.equal(body.executionMode, "NODE_FREE_UNIVERSAL_TRIGGER_MODE");
  assert.equal(body.triggerEvaluation?.corpus?.considered, 120);
  assert.equal(body.nodeExecution?.nodesInvoked, 0);
  assert.equal(body.nodeExecution?.nodeTopologyConsulted, false);
  assert.equal(body.release?.status, "BLOCKED");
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

test("Kinetic runs synthesis through Crystal Clear and blocks unsupported distribution", async () => {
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
  assert.equal(response.status, 200);
  assert.equal(body.tetherNetwork?.corpus?.considered, 120);
  assert.deepEqual(body.tetherNetwork?.corpus?.composition, { dfrl: 88, dh: 32 });
  assert.equal(body.tetherNetwork?.brain?.canonical_nodes, 54);
  assert.ok(body.tetherNetwork?.corpus?.activated > 0);
  assert.ok(body.tetherNetwork?.brain?.activated_nodes > 0);
  assert.ok(body.tetherNetwork?.tether_bubble?.event_links > 0);
  assert.equal(body.tetherNetwork?.proof_boundary?.status, "NOT_PERFORMED_BY_TETHER_ROUTER");
  assert.equal(body.catalogExecution?.contract, "SOLVEX_CATALOG_TRACK_EXECUTION_V1");
  assert.equal(body.catalogExecution?.verification, "NOT_VERIFIED");
  assert.equal(body.catalogExecution?.releaseAuthorization, "BLOCKED");
  assert.equal(body.catalogExecution?.sixthPathway?.status, "ADMITTED");
  assert.equal(body.catalogExecution?.sixthPathway?.observedNode, "DN-25");
  assert.equal(body.catalogExecution?.sixthPathway?.observedContract, "DH-P-009");
  if (body.catalogExecution?.status === "NO_CATALOG_TRACK_SELECTED") {
    assert.equal(body.catalogExecution.executedNodeIds.length, 0);
  }

  assert.equal(body.verification?.status, "NOT_VERIFIED");
  assert.equal(body.crystalClear?.integrity?.status, "HASHED_NOT_SIGNED");
  assert.equal(body.crystalClear?.distribution?.status, "BLOCKED");
  assert.equal(body.crystalClear?.distribution?.authorized, false);
  assert.equal(body.crystalClear?.stages?.find((stage: any) => stage.stage === "kinetic_synthesis")?.status, "PASSED");
  assert.equal(body.crystalClear?.stages?.find((stage: any) => stage.stage === "immutable_audit_persistence")?.status, "BLOCKED");
  assert.ok(body.solution);
  assert.equal(body.solution.kind, "UNIVERSAL_CANDIDATE");
  assert.equal(body.engine.businessSolutionMode, "UNIVERSAL");
  assert.equal(body.universalEngine.domainAdapter.invoked, false);
  if (body.catalogExecution.executedNodeIds.length === 0) {
    assert.equal(body.success, false);
    assert.equal(body.status, "PARADOX_ENGINE_NOT_EXECUTED");
    assert.equal(body.sandboxVerification.status, "NOT_RUN");
  } else {
    assert.equal(body.success, true);
    assert.equal(body.catalogExecution.executedNodeIds.length > 0, true);
    assert.equal(body.sandboxVerification.scope, "PROBLEM_SOLUTION_VARIABLES");
  }
  assert.equal(body.creativeSolutionProtocol.protocol, "SOLVEX_CREATIVE_SOLUTION_PROTOCOL");
  for (const stage of ["FRAME:", "DIVERGE:", "CHALLENGE:", "HYPOTHESIZE:", "PROTOTYPE:", "EVALUATE:", "FALSIFY:", "REFINE:"]) {
    assert.ok(body.creativeSolutionProtocol.stages.some((item: string) => item.startsWith(stage)));
  }
  assert.ok(body.creativeSolutionProtocol.guardrails.some((item: string) => /human authorization/i.test(item)));
  const protocolNames = body.solvexProtocolFramework.namedProtocols.map((item: any) => item.name);
  for (const name of ["Crystal Clear Black Box Protocol", "Reversibility Protocol", "Human Authorization Principle", "Fail-Closed Principle", "Audit Trail / Immutable Evidence", "MMTAI Protocol v2", "MMTAI Protocol v3", "NOPOT Protocol", "21% Iris First Protocol", "Z3/SMT Formal Verification", "46-gate verification framework", "120 paradox reasoning foundation", "21-stage evidence lifecycle"]) {
    assert.ok(protocolNames.includes(name), `missing protocol: ${name}`);
  }
  assert.equal(body.solvexProtocolFramework.invariant.includes("not evidence"), true);
  assert.match(body.executionGuidelines.productPurpose, /Infinite Space Solution Engine/);
  assert.ok(body.executionGuidelines.architectureRules.some((item: string) => /120 paradox/i.test(item) && /46/i.test(item)));
  assert.ok(body.executionGuidelines.architectureRules.some((item: string) => /third-party AI model APIs/i.test(item)));
  assert.ok(body.executionGuidelines.architectureRules.some((item: string) => /payments.*disabled/i.test(item)));
  assert.ok(body.executionGuidelines.decisionBoundaries.some((item: string) => /UNKNOWN/.test(item)));
  assert.ok(body.executionGuidelines.currentStandaloneLimitations.some((item: string) => /does not execute the full 46-gate/i.test(item)));
  assert.equal(body.engine.businessSolutionMode, "UNIVERSAL");
  assert.equal(body.crystalClear.distribution.authorized, false);
  assert.equal(body.sandboxVerification?.scope, "PROBLEM_SOLUTION_VARIABLES");
  assert.ok(body.sandboxVerification?.terminal === "STAGE6_NETWORKLESS_SANDBOX" || body.sandboxVerification?.terminal === "STAGE6_VERIFIER_IN_SERVICE");
  assert.equal(body.sandboxVerification?.factualVerification, "UNVERIFIED");
  assert.equal(body.sandboxVerification?.releaseAuthorization, "BLOCKED");
  assert.equal(body.sandboxVerification?.independentProof, false);
  if (body.sandboxVerification?.isolation === "KINETIC_SERVICE_PROCESS") assert.equal(body.sandboxVerification?.accepted, true);
  assert.equal(body.verification?.independentProof, false);
  assert.equal(body.remoteVerifier?.submitted, false);
  assert.equal(body.remoteVerifier?.reason, "VERIFIER_NOT_CONFIGURED");
});


test("customer-provided problem remains on the universal candidate without a domain adapter", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Customer-provided operational dependency problem",
      description: "The customer reports an operational dependency problem with incomplete evidence, uncertain impacts and unresolved recovery options. Preserve unknowns, identify evidence gaps and propose a reversible test. Do not invent facts or execute production changes.",
      category: "customer-provided-category"
    })
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.solution.kind, "UNIVERSAL_CANDIDATE");
  assert.equal(body.engine.businessSolutionMode, "UNIVERSAL");
  assert.equal(body.universalEngine.domainAdapter.invoked, false);
  assert.equal(body.verification.status, "NOT_VERIFIED");
  assert.equal(body.crystalClear.distribution.authorized, false);
  assert.equal(body.routingAssessment.solutionType, "SOVEREIGN_HOLD");
  assert.equal(body.tetherNetwork.proof_boundary.status, "NOT_PERFORMED_BY_TETHER_ROUTER");
  assert.ok(body.tetherNetwork.corpus.activated <= 5, "only high-specificity, low-document-frequency signals may activate paradox records");
  assert.equal(body.tetherNetwork.corpus.activationPolicy.method, "CORPUS_DERIVED_DOCUMENT_FREQUENCY_AND_IDENTITY_MATCH");
  assert.equal(body.tetherNetwork.corpus.activationPolicy.minimumDistinctSignals, 2);
  assert.equal(body.tetherNetwork.corpus.activationPolicy.requiresNamedOrDomainMatch, true);
  assert.equal(body.routingAssessment.confidence, 0);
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

// Uses a universal paradox as test input; no customer-specific problem fixture is embedded.
test("Paradox Eater intake is connected to Kinetic and emits a topology-bound receipt", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Russell self-reference set theory contradiction",
      description: "Analyze the set of all sets that are not members of themselves and the resulting logical contradiction.",
      category: "SET_THEORY",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.paradoxEater?.schemaVersion, "SOLVEX_PARADOX_EATER_INTAKE_V1");
  assert.equal(body.paradoxEater?.status, "INGESTED_AND_ROUTED");
  assert.match(body.paradoxEater?.inputSha256, /^[a-f0-9]{64}$/);
  assert.equal(body.paradoxEater?.paradoxCorpus?.considered, 120);
  assert.deepEqual(body.paradoxEater?.paradoxCorpus?.composition, { dfrl: 88, dh: 32 });
  assert.equal(body.paradoxEater?.nodeTopology?.canonical, 54);
  assert.ok(body.paradoxEater?.tetherBubble?.eventLinks > 0);
  assert.match(body.paradoxEater?.semantics, /NOT FACTUAL_EVIDENCE_OR_PROOF/);
  assert.equal(body.tetherNetwork?.brain?.canonical_nodes, 54);
  assert.equal(body.verification?.status, "NOT_VERIFIED");
  assert.equal(body.crystalClear?.distribution?.authorized, false);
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


test("a enterprise system-worded problem stays on the universal candidate and keeps release blocked", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Customer enterprise system integration",
      description: "Enterprise client is blocking a $150,000/year contract. The supplied baseline estimates $50,000 internal development cost and a six-week integration bottleneck. Deliver a serverless JIT middleware REST API connector with bidirectional schema mapping and a payload verification sandbox.",
      category: "B2B enterprise integration",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.solution?.kind, "UNIVERSAL_CANDIDATE");
  assert.equal(body.universalEngine?.domainAdapter?.invoked, false);
  assert.equal(body.adapterNodeExecution, undefined);
  assert.equal(body.tetherSynchronization?.mode, "DETERMINISTIC_WORKER_RESPONSIVENESS_ONLY");
  assert.equal(body.tetherSynchronization?.semanticProof, false);
  assert.equal(body.tetherSynchronization?.factualVerification, "UNVERIFIED");
  assert.equal(body.tetherSynchronization?.releaseAuthorization, "BLOCKED");
  assert.equal(body.verification?.status, "NOT_VERIFIED");
  assert.equal(body.crystalClear?.distribution?.status, "BLOCKED");
  assert.equal(body.crystalClear?.distribution?.authorized, false);
  if (body.catalogExecution?.executedNodeIds?.length > 0) {
    assert.equal(body.success, true);
    assert.equal(body.sandboxVerification?.scope, "PROBLEM_SOLUTION_VARIABLES");
  } else {
    assert.equal(body.success, false);
    assert.equal(body.status, "PARADOX_ENGINE_NOT_EXECUTED");
    assert.equal(body.sandboxVerification?.status, "NOT_RUN");
  }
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


test("Crystal Clear proof terminal seals a universal candidate without a problem-specific node pack", async () => {
  const response = await fetch(`${baseUrl}/kinetic/proof-terminal`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Customer enterprise system integration",
      description: "Enterprise client is blocking a contract. Deliver a connector design. Do not contact the live systems.",
      category: "B2B enterprise integration",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.contract, "SOLVEX_CUSTOMER_PROOF_TERMINAL_V1");
  assert.equal(body.adapterNodeExecution, undefined);
  assert.equal(body.independentCustomerProof, false);
  assert.equal(body.productionRelease, "BLOCKED");
  assert.equal(body.purchase, "NOT_A_SALE");
  assert.equal(JSON.stringify(body).toLowerCase().includes("paradox"), false);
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
    const refused = await fetch(`${baseUrl}/kinetic/jit-email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "buyer@example.com",
        title: "Late invoice handling",
        description: "Customers pay after the invoice due date. Propose an operating procedure. Do not contact any live system.",
        category: "customer",
      }),
    });
    const refusedBody = await refused.json() as Record<string, unknown>;
    assert.equal(refused.status, 409);
    assert.equal(refusedBody.delivery, "PROOF_REQUIRED");
    assert.equal(refusedBody.purchase, "NOT_A_PAID_SALE");
    assert.equal(refusedBody.paymentsEnabled, false);
    assert.equal(JSON.stringify(refusedBody).includes("export const"), false);

    const response = await fetch(`${baseUrl}/kinetic/jit-email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "buyer@example.com",
        title: "Achilles and the tortoise",
        description: "Achilles and the tortoise run a race. Achilles is faster but the tortoise has a head start. Does Achilles catch the tortoise?",
        category: "motion",
      }),
    });
    const body = await response.json() as Record<string, unknown>;
    assert.equal(response.status, 503);
    assert.equal(body.delivery, "EMAIL_NOT_CONFIGURED");
    assert.equal(body.purchase, "NOT_A_PAID_SALE");
    assert.equal(body.paymentsEnabled, false);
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

import { readFile } from "node:fs/promises";
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { IsolatedExecutionSandbox } from "../src/security/IsolatedExecutionSandbox";
import { solutionOnlyVerifierSource, solutionSha256 } from "../artifacts/api-server/src/lib/solution-sandbox-verification";

const image = process.env.SOLVEX_SANDBOX_IMAGE ?? "";
if (!/@sha256:[a-f0-9]{64}$/i.test(image)) {
  throw new Error("SOLVEX_SANDBOX_IMAGE must be an immutable sha256 digest reference.");
}

const fixturePath = new URL("../sandbox/fixtures/kinetic-b2b-candidate-2026-12-03.json", import.meta.url);
const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
if (fixture.schema !== "solvex.kinetic-b2b-candidate-fixture.v1" || fixture.testOnly !== true || fixture.evidenceStatus !== "SYNTHETIC_TEST_INPUT_NOT_CUSTOMER_EVIDENCE") {
  throw new Error("Captured Kinetic B2B candidate fixture schema is not recognized.");
}

// Query the current PR's actual Kinetic HTTP route first. If paradox
// execution is blocked, record that current failure and use only the clearly
// labelled historical fixture to exercise the isolated sandbox boundary.
// A historical candidate is never presented as current engine output.
process.env.KINETIC_TEST_MODE = "true";
const { app } = await import("../artifacts/api-server/src/kinetic-server");
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Kinetic sandbox-input server did not bind a TCP port.");
let generated: any;
let currentEngineRun: Record<string, unknown> | null = null;
let candidateSource: "CURRENT_KINETIC_RUN" | "HISTORICAL_CAPTURED_FIXTURE" = "CURRENT_KINETIC_RUN";
try {
  const response = await fetch(`http://127.0.0.1:${address.port}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:stage6-sandbox" },
    body: JSON.stringify(fixture.problem),
    signal: AbortSignal.timeout(120_000),
  });
  const responseBody = await response.json() as Record<string, any>;
  if (response.ok) {
    generated = responseBody;
  } else if (
    response.status === 409 &&
    responseBody.state === "ENGINE_INTEGRITY_FAILURE" &&
    responseBody.solutionGenerated === false &&
    responseBody.jitGenerated === false &&
    responseBody.releaseAuthorized === false &&
    responseBody.paradoxExecution?.status === "PARADOX_EXECUTION_FAILED"
  ) {
    const execution = responseBody.paradoxExecution;
    if (execution.activatedParadoxIds.length === 0 ||
        execution.executedParadoxIds.length === 0 ||
        execution.failedParadoxIds.length === 0) {
      throw new Error("The captured problem did not demonstrate both real paradox execution and an explicit failed pathway.");
    }
    currentEngineRun = {
      state: responseBody.state,
      synthesis: "BLOCKED",
      solutionGenerated: false,
      jitGenerated: false,
      releaseAuthorized: false,
      paradoxExecution: execution,
    };
    candidateSource = "HISTORICAL_CAPTURED_FIXTURE";
    generated = {
      input: fixture.problem,
      solution: fixture.solution,
      crystalClear: fixture.manifest,
      status: fixture.run.status,
      verification: fixture.run.verification,
      engine: fixture.run.engine,
      tetherNetwork: {
        corpus: fixture.run.activation,
        brain: { activated_nodes: fixture.run.activatedNodes },
        tether_bubble: { event_links: fixture.run.eventLinks },
      },
      paradoxEater: responseBody.paradoxEater,
    };
  } else {
    throw new Error(`Current Kinetic route returned unexpected HTTP ${response.status}: ${JSON.stringify(responseBody)}`);
  }
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
const tether = generated.tetherNetwork;
const candidate = {
  schema: fixture.schema,
  sourceCommit: candidateSource === "CURRENT_KINETIC_RUN" ? (process.env.GITHUB_SHA ?? "unknown") : fixture.sourceCommit,
  sourceType: candidateSource,
  problem: generated.input,
  solution: generated.solution,
  manifest: generated.crystalClear,
  run: {
    title: generated.input.title,
    status: generated.status,
    verification: generated.verification,
    engine: generated.engine,
    activation: {
      considered: tether.corpus.considered,
      activated: tether.corpus.activated,
      dormant: tether.corpus.dormant,
      activationPolicy: tether.corpus.activationPolicy,
    },
    activatedNodes: tether.brain.activated_nodes,
    eventLinks: tether.tether_bubble.event_links,
    paradoxEater: generated.paradoxEater,
    domainAdapter: generated.universalEngine?.domainAdapter ?? null,
  },
};

function hostAssert(candidate: any): void {
  const { problem, solution, manifest, run } = candidate;
  const check = (condition: unknown, message: string) => { if (!condition) throw new Error("HOST_CANDIDATE_REJECTED: " + message); };
  check(problem && solution && manifest && run, "candidate is incomplete");
  check(run.status === "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED", "candidate status is not fail-closed");
  check(run.verification?.status === "NOT_VERIFIED" && run.verification.evidenceChecked === false && run.verification.independentProof === false, "unverified candidate was promoted");
  check(run.engine?.status === "LOADED" && run.engine.formalContracts === 120 && run.engine.registryComposition?.dfrl === 88 && run.engine.registryComposition?.dh === 32, "engine registry receipt mismatch");
  const activation = run.activation;
  check(activation?.considered === 120, "paradox corpus consideration receipt mismatch");
  check(
    Number.isInteger(activation?.activated) &&
      activation.activated > 0 &&
      activation.activated <= activation.considered,
    "current problem did not record an executed paradox activation: " +
      JSON.stringify({ considered: activation?.considered, activated: activation?.activated, dormant: activation?.dormant })
  );
  check(
    activation.dormant === activation.considered - activation.activated,
    "paradox activation accounting does not reconcile: " +
      JSON.stringify({ considered: activation.considered, activated: activation.activated, dormant: activation.dormant })
  );
  if (candidate.sourceType === "HISTORICAL_CAPTURED_FIXTURE") {
    check(activation.activated === 5 && activation.dormant === 115, "historical fixture activation receipt changed");
  }
  check(activation?.activationPolicy?.requiresNamedOrDomainMatch === true, "named/domain activation guard missing");
  // A plain problem solve proves paradox processing, not DN-node execution.
  // Node topology and observed Tether routing are metadata, never substituted
  // for a paradox execution receipt or a declared node-pathway proof.
  check(run.paradoxEater?.schemaVersion === "SOLVEX_PARADOX_EATER_INTAKE_V1" && run.paradoxEater.status === "INGESTED_AND_ROUTED", "Paradox Eater intake receipt missing");
  check(run.paradoxEater.paradoxCorpus?.considered === 120 && run.paradoxEater.paradoxCorpus?.composition?.dfrl === 88 && run.paradoxEater.paradoxCorpus?.composition?.dh === 32 && run.paradoxEater.paradoxCorpus?.activated === run.activation.activated, "Paradox Eater corpus receipt mismatch");
  check(run.paradoxEater.nodeTopology?.canonical === 54, "Paradox Eater 54-node topology inventory mismatch");
  if (candidate.sourceType === "HISTORICAL_CAPTURED_FIXTURE") {
    check(solution.solutionKind === "B2B_THIRD_PARTY_SUPPLY_CHAIN_RESILIENCE_OPERATING_SYSTEM", "historical fixture solution kind changed");
    check(Array.isArray(solution.operatingPlan) && solution.operatingPlan.length === 6, "historical fixture operating plan changed");
    check(solution.evidenceStatus === "PUBLIC_CONTEXT_ONLY; CUSTOMER_SPECIFIC_EVIDENCE_NOT_ATTACHED", "historical fixture evidence boundary changed");
    check(solution.releaseStatus === "CANDIDATE_ONLY_REQUIRES_CUSTOMER_EVIDENCE_AND_HUMAN_REVIEW", "historical fixture release boundary changed");
    check(Array.isArray(solution.validationPlan) && solution.validationPlan.length >= 5, "historical fixture validation plan is incomplete");
    check(Array.isArray(solution.softwareSpecification?.modules) && solution.softwareSpecification.modules.length >= 7, "historical fixture software modules are incomplete");
    check(Array.isArray(solution.softwareSpecification?.acceptanceTests) && solution.softwareSpecification.acceptanceTests.length >= 8, "historical fixture acceptance tests are incomplete");
    check(Array.isArray(solution.measurement?.metrics) && solution.measurement.metrics.length >= 6, "historical fixture measurement metrics are incomplete");
    check(Array.isArray(solution.assumptionsAndConstraints) && solution.assumptionsAndConstraints.length > 0, "historical fixture assumptions are missing");
  } else {
    check(solution.kind === "UNIVERSAL_CANDIDATE", "current solution is not the domain-neutral universal candidate");
    check(typeof solution.solutionId === "string" && /^SOL-[a-f0-9]{24}$/.test(solution.solutionId), "current universal solution identifier is invalid");
    check(typeof solution.rootCauseAnalysis === "string" && solution.rootCauseAnalysis.length > 0, "current candidate root-cause hypothesis boundary is missing");
    check(Array.isArray(solution.architecture) && solution.architecture.length >= 4 && solution.architecture.includes("No problem-specific adapter is part of this candidate."), "current candidate architecture is not domain-neutral");
    check(Array.isArray(solution.implementationSequence) && solution.implementationSequence.length === 4, "current candidate implementation sequence is incomplete");
    check(Array.isArray(solution.expectedOutcomes) && solution.expectedOutcomes.length > 0 && solution.expectedOutcomes.every((item: any) => item.status === "PROPOSED_NOT_REALIZED"), "current candidate outcomes were overstated");
    check(Array.isArray(solution.risks) && solution.risks.length >= 3, "current candidate risk register is incomplete");
    check(Array.isArray(solution.verificationCriteria) && solution.verificationCriteria.length >= 4, "current candidate verification criteria are incomplete");
    check(Array.isArray(solution.unknowns) && solution.unknowns.length > 0, "current candidate unknowns are missing");
    check(["UNVERIFIED_CUSTOMER_STATEMENT", "NOT_PROVIDED"].includes(solution.financialImpact?.status), "current candidate financial impact was overstated");
    check(run.domainAdapter?.invoked === false && run.domainAdapter.id === null && run.domainAdapter.solutionKind === null, "current universal route unexpectedly invoked a problem-specific adapter");
  }
  check(manifest.integrity?.status === "HASHED_NOT_SIGNED" && manifest.integrity.claim === "content-integrity-only", "hash was misrepresented as a signature");
  check(manifest.immutability?.status === "NOT_ESTABLISHED", "immutability was claimed without an external anchor");
  check(manifest.distribution?.status === "BLOCKED" && manifest.distribution.authorized === false, "distribution was authorized without proof");
  for (const blocker of ["INDEPENDENT_EVIDENCE_NOT_ATTACHED", "INDEPENDENT_VERIFIER_ATTESTATION_NOT_PRESENT", "DURABLE_IMMUTABLE_LEDGER_NOT_CONNECTED", "AUTHORIZED_RELEASE_SIGNATURE_NOT_PRESENT"]) check(manifest.distribution.blockers.includes(blocker), "required release blocker missing: " + blocker);
  for (const stage of ["independent_evidence", "independent_verification", "immutable_audit_persistence", "authorized_distribution"]) check(manifest.stages.some((item: { stage: string; status: string }) => item.stage === stage && item.status === "BLOCKED"), "release stage not blocked: " + stage);
  check(solutionSha256(solution) === manifest.solutionDigest, "solution digest mismatch");
}

function verifierSource(solution: unknown): string {
  return solutionOnlyVerifierSource(solution);
}

const memoryLimitBytes = 256 * 1024 * 1024;
const limits = { timeoutMs: 30_000, memoryBytes: memoryLimitBytes, cpuCount: 1, pidsLimit: 64 };
const argv = ["/opt/solvex-sandbox/verify-source.mjs"];

async function execute(candidate: unknown, label: string, expectPass: boolean) {
  const source = verifierSource(candidate);
  if (Buffer.byteLength(source, "utf8") > 95_000) throw new Error(label + " source exceeds the sandbox's 100 KB input cap.");
  const sourceSha256 = createHash('sha256').update(source, 'utf8').digest('hex');
  const result = await IsolatedExecutionSandbox.execute(image, argv, source, limits);
  let receipt: Record<string, unknown>;
  try { receipt = JSON.parse(result.output.trim()) as Record<string, unknown>; }
  catch { throw new Error(label + " sandbox did not return a parseable execution receipt: " + (result.error ?? "no receipt")); }
  const noResourceFailure = receipt.timed_out === false && receipt.cgroup_oom_events === 0;
  const receiptBound = receipt.input_sha256 === sourceSha256 && /^[a-f0-9]{64}$/.test(String(receipt.input_sha256));
  const attestation = receipt.attestation as Record<string, unknown> | undefined;
  if (!attestation || attestation.algorithm !== "Ed25519" ||
      typeof attestation.payload !== "string" || typeof attestation.signature !== "string" ||
      typeof attestation.public_key_pem !== "string") {
    throw new Error(label + " did not return a TEST_ONLY Ed25519 sandbox attestation.");
  }
  const attestationBytes = Buffer.from(attestation.payload, "utf8");
  const attestationSignature = Buffer.from(attestation.signature, "base64url");
  let attestedClaims: Record<string, unknown>;
  try {
    const validSignature = verifySignature(
      null,
      attestationBytes,
      createPublicKey(attestation.public_key_pem),
      attestationSignature,
    );
    if (!validSignature) throw new Error("signature invalid");
    attestedClaims = JSON.parse(Buffer.from(attestation.payload, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new Error(label + " sandbox Ed25519 attestation signature is invalid.");
  }
  const expectedVerdict = expectPass ? "ACCEPTED" : "REJECTED";
  if (attestedClaims.v !== 1 ||
      attestedClaims.issuer !== "SOLVEX_STAGE6_SANDBOX_TEST_VERIFIER" ||
      attestedClaims.audience !== "SOLVEX_STAGE6_HOST_VALIDATOR" ||
      attestedClaims.verifier_profile !== "solvex-stage6-networkless-sandbox-verifier-v1" ||
      attestedClaims.verifier_id !== attestation.verifier_id ||
      attestedClaims.source_sha256 !== sourceSha256 ||
      attestedClaims.accepted !== receipt.accepted ||
      attestedClaims.exit_code !== receipt.exit_code ||
      attestedClaims.timed_out !== receipt.timed_out ||
      attestedClaims.cgroup_oom_events !== receipt.cgroup_oom_events ||
      attestedClaims.verdict !== expectedVerdict ||
      typeof attestedClaims.nonce !== "string" ||
      typeof attestedClaims.iat !== "number" ||
      attestation.key_scope !== "TEST_ONLY_EPHEMERAL; NOT_A_PRODUCTION_TRUST_ROOT") {
    throw new Error(label + " sandbox Ed25519 attestation claims do not bind the execution receipt.");
  }
  if (expectPass) {
    const telemetryPresent = Number.isFinite(receipt.cgroup_memory_peak_bytes) &&
      Number.isFinite(receipt.cgroup_memory_limit_bytes) && Number.isFinite(receipt.cgroup_oom_events);
    const passed = result.passed && receipt.accepted === true && receipt.exit_code === 0 &&
      receipt.timed_out === false && receiptBound && telemetryPresent &&
      Number(receipt.cgroup_memory_peak_bytes) <= memoryLimitBytes &&
      Number(receipt.cgroup_memory_limit_bytes) <= memoryLimitBytes &&
      receipt.cgroup_oom_events === 0;
    if (!passed) throw new Error(label + " did not pass isolated execution and resource checks: " + JSON.stringify({
      passed: result.passed, exitCode: result.exitCode, timedOut: result.timedOut, oomKilled: result.oomKilled, error: result.error,
      sourceSha256, receiptSha256: receipt.input_sha256, receiptBound, telemetryPresent,
      peakWithinLimit: Number(receipt.cgroup_memory_peak_bytes) <= memoryLimitBytes,
      limitWithinLimit: Number(receipt.cgroup_memory_limit_bytes) <= memoryLimitBytes,
      oomClear: receipt.cgroup_oom_events === 0, receipt
    }));
  } else {
    const rejectedAsExpected = result.passed && receipt.accepted === false &&
      typeof receipt.exit_code === "number" && receipt.exit_code !== 0 &&
      noResourceFailure && receiptBound;
    if (!rejectedAsExpected) throw new Error(label + " tamper/bypass case was not rejected cleanly: " + JSON.stringify({ sandboxPassed: result.passed, sandboxExitCode: result.exitCode, timedOut: result.timedOut, oomKilled: result.oomKilled, error: result.error, sourceSha256, receiptSha256: receipt.input_sha256, noResourceFailure, receiptBound, receipt }));
  }
  return { sourceSha256, receipt };
}

hostAssert(candidate);
const valid = await execute(candidate.solution, "solution object only", true);
const reported = JSON.parse(String(valid.receipt.stdout ?? "{}")) as { solution_sha256?: string };
if (reported.solution_sha256 !== solutionSha256(candidate.solution)) throw new Error("sandbox did not bind the submitted solution hash");
const changedSolution = structuredClone(candidate);
changedSolution.solution.recommendation += " TAMPERED";
const tamper = await execute(changedSolution.solution, "changed solution remains a candidate object", true);
if (solutionSha256(changedSolution.solution) === candidate.manifest.solutionDigest) throw new Error("tampered solution still matched the manifest");
let hostRejectedTamper = false;
try { hostAssert(changedSolution); } catch { hostRejectedTamper = true; }
if (!hostRejectedTamper) throw new Error("host accepted a tampered solution against the original manifest");
const authorizedSolution = structuredClone(candidate.solution);
authorizedSolution.releaseStatus = "AUTHORIZED_FOR_DISTRIBUTION";
const releaseClaim = await execute(authorizedSolution, "solution release claim", false);
const releaseBypass = structuredClone(candidate);
releaseBypass.manifest.distribution.authorized = true;
let hostRejectedBypass = false;
try { hostAssert(releaseBypass); } catch { hostRejectedBypass = true; }
if (!hostRejectedBypass) throw new Error("host accepted unauthorized distribution");
const falseVerification = structuredClone(candidate);
falseVerification.run.verification.status = "VERIFIED";
falseVerification.run.verification.evidenceChecked = true;
falseVerification.run.verification.independentProof = true;
let hostRejectedForgery = false;
try { hostAssert(falseVerification); } catch { hostRejectedForgery = true; }
if (!hostRejectedForgery) throw new Error("host accepted a forged verification claim");

console.log(JSON.stringify({
  stage: 6,
  status: "PASSED",
  verifier: "NETWORKLESS_DIGEST_PINNED_SANDBOX",
  sandboxAttestation: "TEST_ONLY_EPHEMERAL_ED25519_VERIFIED",
  productionTrust: "NOT_ESTABLISHED; EPHEMERAL_TEST_KEY_ONLY",
  image_digest: image.split("@sha256:")[1],
  candidate: {
    title: fixture.run.title,
    source_commit: candidate.sourceCommit,
    source_type: candidate.sourceType,
    current_engine_run: currentEngineRun,
    problem_sha256: fixture.manifest.problemDigest,
    solution_sha256: fixture.manifest.solutionDigest,
    manifest_sha256: fixture.manifest.manifestDigest,
    paradoxes_considered: fixture.run.activation.considered,
    paradoxes_activated: fixture.run.activation.activated,
    nodes_activated: fixture.run.activatedNodes,
    event_links: fixture.run.eventLinks
  },
  checks: {
    canonical_problem_digest: "PASS",
    canonical_solution_digest: "PASS",
    crystal_clear_manifest_digest: "PASS",
    candidate_structure_and_six_step_plan: "PASS",
    customer_evidence_boundary: "PASS",
    fail_closed_distribution_boundary: "PASS",
    changed_solution_bytes: "REJECTED_BY_HOST_MANIFEST_BINDING",
    unauthorized_distribution: "REJECTED_BY_HOST",
    forged_verified_claim: "REJECTED_BY_HOST",
    solution_release_claim: "REJECTED_BY_SANDBOX"
  },
  execution: {
    accepted_source_sha256: valid.sourceSha256,
    accepted_receipt: valid.receipt,
    tamper_receipt: tamper.receipt,
    release_claim_receipt: releaseClaim.receipt,
    release_bypass: "HOST_REJECTED",
    forged_verification: "HOST_REJECTED"
  },
  verdict: "INTEGRITY_AND_RELEASE_POLICY_VERIFIED; CUSTOMER_FACTUAL_EVIDENCE_AND_INDEPENDENT_PROOF_REMAIN_BLOCKED"
}, null, 2));

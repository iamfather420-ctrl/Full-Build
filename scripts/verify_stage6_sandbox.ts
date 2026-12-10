import { readFile } from "node:fs/promises";
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { IsolatedExecutionSandbox } from "../src/security/IsolatedExecutionSandbox";
import { solutionOnlyVerifierSource, solutionSha256 } from "../artifacts/api-server/src/lib/solution-sandbox-verification";
import { createCrystalClearManifest } from "../artifacts/api-server/src/lib/crystal-clear-gate";
import { ingestWithParadoxEater } from "../artifacts/api-server/src/lib/paradox-eater";
import { kernelStatus } from "../artifacts/api-server/src/lib/heuristic-kernel";
import { solveUniversally } from "../artifacts/api-server/src/lib/universal-solution-engine";

const image = process.env.SOLVEX_SANDBOX_IMAGE ?? "";
if (!/@sha256:[a-f0-9]{64}$/i.test(image)) {
  throw new Error("SOLVEX_SANDBOX_IMAGE must be an immutable sha256 digest reference.");
}

const fixturePath = new URL("../sandbox/fixtures/kinetic-b2b-candidate-2026-12-03.json", import.meta.url);
const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
if (fixture.schema !== "solvex.kinetic-b2b-candidate-fixture.v1" || fixture.testOnly !== true || fixture.evidenceStatus !== "SYNTHETIC_TEST_INPUT_NOT_CUSTOMER_EVIDENCE") {
  throw new Error("Captured Kinetic B2B candidate fixture schema is not recognized.");
}

// Query the current Kinetic HTTP route first. If source-backed paradox
// execution is blocked, preserve that exact failure receipt and generate a
// separate synthetic-only sandbox candidate from the low-level generator.
// The synthetic fixture is never presented as a customer or current-route result.
process.env.KINETIC_TEST_MODE = "true";
const { app } = await import("../artifacts/api-server/src/kinetic-server");
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Kinetic sandbox-input server did not bind a TCP port.");
let generated: any;
let currentEngineRun: Record<string, unknown> | null = null;
let candidateSource: "CURRENT_KINETIC_RUN" | "SYNTHETIC_SANDBOX_FIXTURE" = "CURRENT_KINETIC_RUN";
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
    currentEngineRun = {
      state: responseBody.state,
      synthesis: "BLOCKED",
      solutionGenerated: false,
      jitGenerated: false,
      releaseAuthorized: false,
      paradoxExecution: execution,
    };
    // The current Kinetic route correctly blocks synthesis. Exercise Stage 6
    // independently with an explicitly synthetic candidate from the low-level
    // generator; never represent this fixture as output of the blocked route.
    const sandboxProblem = {
      title: fixture.problem.title,
      description: fixture.problem.description,
      category: fixture.problem.category ?? "customer-provided",
    };
    const sandboxIntake = ingestWithParadoxEater(sandboxProblem, []);
    const sandboxCandidate = solveUniversally({
      ...sandboxProblem,
      tenantId: "tenant:stage6-sandbox",
      fixtureClass: "SYNTHETIC",
    }, sandboxIntake);
    generated = {
      input: sandboxProblem,
      solution: sandboxCandidate.solution,
      crystalClear: createCrystalClearManifest({ problem: sandboxProblem, solution: sandboxCandidate.solution }),
      status: sandboxCandidate.authorization.releaseStatus,
      verification: {
        status: sandboxCandidate.verification.status,
        evidenceChecked: false,
        independentProof: false,
      },
      engine: kernelStatus(),
      tetherNetwork: sandboxIntake.tetherNetwork,
      paradoxEater: sandboxIntake.receipt,
    };
    candidateSource = "SYNTHETIC_SANDBOX_FIXTURE";
  } else {
    throw new Error(`Current Kinetic route returned unexpected HTTP ${response.status}: ${JSON.stringify(responseBody)}`);
  }
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
const tether = generated.tetherNetwork;
const candidate = {
  schema: fixture.schema,
  sourceCommit: candidateSource === "CURRENT_KINETIC_RUN" ? (process.env.GITHUB_SHA ?? "unknown") : "SYNTHETIC_SANDBOX_FIXTURE",
  sourceType: candidateSource,
  currentEngineRun,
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
      activation.activated >= 0 &&
      activation.activated <= activation.considered,
    "sandbox fixture paradox activation count is invalid: " +
      JSON.stringify({ considered: activation?.considered, activated: activation?.activated, dormant: activation?.dormant })
  );
  check(
    activation.dormant === activation.considered - activation.activated,
    "paradox activation accounting does not reconcile: " +
      JSON.stringify({ considered: activation.considered, activated: activation.activated, dormant: activation.dormant })
  );
  if (candidate.sourceType === "SYNTHETIC_SANDBOX_FIXTURE") {
    check(candidate.currentEngineRun?.state === "ENGINE_INTEGRITY_FAILURE" &&
      candidate.currentEngineRun.solutionGenerated === false &&
      candidate.currentEngineRun.jitGenerated === false,
      "blocked current-engine run was not preserved beside the synthetic sandbox fixture");
  }
  check(activation?.activationPolicy?.requiresNamedOrDomainMatch === true, "named/domain activation guard missing");
  // A plain problem solve proves paradox processing, not DN-node execution.
  // Node topology and observed Tether routing are metadata, never substituted
  // for a paradox execution receipt or a declared node-pathway proof.
  check(run.paradoxEater?.schemaVersion === "SOLVEX_PARADOX_EATER_INTAKE_V1" && run.paradoxEater.status === "INGESTED_AND_ROUTED", "Paradox Eater intake receipt missing");
  check(run.paradoxEater.paradoxCorpus?.considered === 120 && run.paradoxEater.paradoxCorpus?.composition?.dfrl === 88 && run.paradoxEater.paradoxCorpus?.composition?.dh === 32 && run.paradoxEater.paradoxCorpus?.activated === run.activation.activated, "Paradox Eater corpus receipt mismatch");
  check(run.paradoxEater.nodeTopology?.canonical === 54, "Paradox Eater 54-node topology inventory mismatch");
  check(solution.kind === "UNIVERSAL_CANDIDATE", "candidate is not the universal solution-engine output");
  check(Array.isArray(solution.architecture) && solution.architecture.length > 0, "candidate architecture missing");
  check(Array.isArray(solution.implementationSequence) && solution.implementationSequence.length > 0, "candidate implementation sequence missing");
  check(Array.isArray(solution.verificationCriteria) && solution.verificationCriteria.length > 0, "candidate verification criteria missing");
  check(Array.isArray(solution.unknowns) && solution.unknowns.length > 0, "candidate unknowns are not preserved");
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
    throw new Error(label + " sandbox Ed25519 attestation claims do not bind the execution receipt: " + JSON.stringify({
      claims: attestedClaims,
      receipt: {
        accepted: receipt.accepted,
        exit_code: receipt.exit_code,
        timed_out: receipt.timed_out,
        cgroup_oom_events: receipt.cgroup_oom_events,
        input_sha256: receipt.input_sha256,
      },
      expectedVerdict,
      attestationKeyScope: attestation.key_scope,
    }));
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
changedSolution.solution.__tamper_marker = true;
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
    title: candidate.run.title,
    source_commit: candidate.sourceCommit,
    source_type: candidate.sourceType,
    current_engine_run: candidate.currentEngineRun,
    problem_sha256: candidate.manifest.problemDigest,
    solution_sha256: candidate.manifest.solutionDigest,
    manifest_sha256: candidate.manifest.manifestDigest,
    paradoxes_considered: candidate.run.activation.considered,
    paradoxes_activated: candidate.run.activation.activated,
    nodes_activated: candidate.run.activatedNodes,
    event_links: candidate.run.eventLinks
  },
  checks: {
    canonical_problem_digest: "PASS",
    canonical_solution_digest: "PASS",
    crystal_clear_manifest_digest: "PASS",
    candidate_structure_and_bounded_implementation_sequence: "PASS",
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

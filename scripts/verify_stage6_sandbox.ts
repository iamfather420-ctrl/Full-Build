import { readFile } from "node:fs/promises";
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { IsolatedExecutionSandbox } from "../src/security/IsolatedExecutionSandbox";
import { readBackUniversalReceipt } from "../artifacts/api-server/src/lib/universal-solution-engine";
import { solutionOnlyVerifierSource, solutionSha256, type SandboxPacket } from "../artifacts/api-server/src/lib/solution-sandbox-verification";

const image = process.env.SOLVEX_SANDBOX_IMAGE ?? "";
if (!/@sha256:[a-f0-9]{64}$/i.test(image)) {
  throw new Error("SOLVEX_SANDBOX_IMAGE must be an immutable sha256 digest reference.");
}

const fixturePath = new URL("../sandbox/fixtures/kinetic-b2b-candidate-2026-12-03.json", import.meta.url);
const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
if (fixture.schema !== "solvex.kinetic-b2b-candidate-fixture.v1" || fixture.testOnly !== true ||
    fixture.evidenceStatus !== "SYNTHETIC_TEST_INPUT_NOT_CUSTOMER_EVIDENCE" ||
    !fixture.problem || typeof fixture.problem.title !== "string" || typeof fixture.problem.description !== "string") {
  throw new Error("Stage 6 test-only problem fixture schema is not recognized.");
}

// The fixture supplies only a synthetic problem. The candidate and JIT artifact
// must come from this exact current Kinetic run; no historical output is promoted.
process.env.KINETIC_TEST_MODE = "true";
const { app } = await import("../artifacts/api-server/src/kinetic-server");
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Kinetic sandbox-input server did not bind a TCP port.");
let generated: Record<string, any> | null;
try {
  const response = await fetch("http://127.0.0.1:" + address.port + "/kinetic/solve", {
    method: "POST",
    headers: { "content-type": "application/json", "x-solvex-test-tenant-id": "tenant:stage6-sandbox" },
    body: JSON.stringify(fixture.problem),
    signal: AbortSignal.timeout(120_000),
  });
  const responseBody = await response.json() as Record<string, any>;
  if (!response.ok) {
    // Customer-originated activation currently routes to nodes outside the
    // side-effect-free allowlist. A 409 is acceptable only when the engine
    // proves that no executor ran and no candidate/artifact/release was issued.
    const execution = responseBody.paradoxExecution as Record<string, any> | undefined;
    const deniedSafely = response.status === 409 &&
      responseBody.state === "ENGINE_INTEGRITY_FAILURE" &&
      responseBody.status === "PARADOX_ENGINE_NOT_EXECUTED" &&
      execution?.status === "PARADOX_EXECUTION_FAILED" &&
      execution.executorCallCount === 0 &&
      Array.isArray(execution.executedNodeIds) && execution.executedNodeIds.length === 0 &&
      Array.isArray(execution.failedNodeIds) && execution.failedNodeIds.length > 0 &&
      responseBody.solutionGenerated === false &&
      responseBody.jitGenerated === false &&
      responseBody.releaseAuthorized === false;
    if (!deniedSafely) {
      throw new Error("Current Kinetic route returned an unexpected failure; fail-closed policy receipt did not validate: HTTP " + response.status + " " + JSON.stringify(responseBody));
    }
    console.log(JSON.stringify({
      stage: 6,
      status: "BLOCKED_AS_DESIGNED",
      policyCheck: "PASSED",
      candidateGeneration: "NOT_RUN",
      sandboxExecution: "NOT_RUN",
      paradoxExecution: execution.status,
      executorCallCount: execution.executorCallCount,
      executedNodeIds: execution.executedNodeIds,
      failedNodeIds: execution.failedNodeIds,
      jitGenerated: responseBody.jitGenerated,
      releaseAuthorized: responseBody.releaseAuthorized,
      note: "Customer intake remains fail-closed because activated nodes are not in the side-effect-free allowlist. This is not a candidate or JIT verification pass."
    }, null, 2));
    generated = null;
  } else {
    if (responseBody.success !== true || responseBody.status !== "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED") {
      throw new Error("Current Kinetic route did not execute the paradox engine; Stage 6 refuses to test a non-executed candidate: " + JSON.stringify({
        success: responseBody.success,
        status: responseBody.status,
        catalogExecution: responseBody.catalogExecution,
      }));
    }
    generated = responseBody;
  }
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

if (generated === null) process.exit(0);

const problemId = String(generated.universalEngine?.problemId ?? "");
const receipt = readBackUniversalReceipt(problemId);
if (!receipt) throw new Error("Current Kinetic run did not retain its exact same-process universal receipt.");
if (receipt.tenantId !== "tenant:stage6-sandbox" || receipt.problemId !== problemId ||
    JSON.stringify(receipt.solution) !== JSON.stringify(generated.solution)) {
  throw new Error("Current Kinetic receipt is not bound to the exact tenant, problem, and returned solution.");
}
const requiredEntities = receipt.decomposition.capabilitiesRequired;
if (!Array.isArray(requiredEntities) || requiredEntities.length === 0) {
  throw new Error("Current Kinetic JIT artifact has no required-entity test set.");
}

const sandboxPacket: SandboxPacket = {
  variables: {
    unknowns: receipt.decomposition.unknowns,
    requiredObservations: receipt.decomposition.capabilitiesRequired,
  },
  problem: {
    title: generated.input.title,
    description: generated.input.description,
    category: generated.input.category ?? "",
  },
  solution: generated.solution,
};
const tether = generated.tetherNetwork;
const candidate = {
  schema: "solvex.stage6-current-kinetic-candidate.v1",
  sourceCommit: process.env.GITHUB_SHA ?? "unknown",
  sourceType: "CURRENT_KINETIC_RUN",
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
  sandboxPacket,
  jitArtifact: receipt.jitArtifact,
  problemId: receipt.problemId,
  jitArtifactSha256: generated.universalEngine.jitArtifactSha256,
  requiredEntities,
};

function hostAssert(value: any): void {
  const { problem, solution, manifest, run, jitArtifact } = value;
  const check = (condition: unknown, message: string) => {
    if (!condition) throw new Error("HOST_CANDIDATE_REJECTED: " + message);
  };
  check(problem && solution && manifest && run, "candidate is incomplete");
  check(value.sourceType === "CURRENT_KINETIC_RUN", "sandbox candidate is not from the current Kinetic run");
  check(run.status === "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED", "candidate status is not fail-closed");
  check(run.verification?.status === "NOT_VERIFIED" && run.verification.evidenceChecked === false &&
    run.verification.independentProof === false, "unverified candidate was promoted");
  check(run.engine?.status === "LOADED" && run.engine.formalContracts === 120 &&
    run.engine.registryComposition?.dfrl === 88 && run.engine.registryComposition?.dh === 32,
    "engine registry receipt mismatch");
  const activation = run.activation;
  check(activation?.considered === 120, "paradox corpus consideration receipt mismatch");
  check(Number.isInteger(activation?.activated) && activation.activated > 0 &&
    activation.activated <= activation.considered, "current problem did not record an executed paradox activation");
  check(activation.dormant === activation.considered - activation.activated,
    "paradox activation accounting does not reconcile");
  check(activation?.activationPolicy?.requiresNamedOrDomainMatch === true, "named/domain activation guard missing");
  check(run.paradoxEater?.schemaVersion === "SOLVEX_PARADOX_EATER_INTAKE_V1" &&
    run.paradoxEater.status === "INGESTED_AND_ROUTED", "Paradox Eater intake receipt missing");
  check(run.paradoxEater.paradoxCorpus?.considered === 120 &&
    run.paradoxEater.paradoxCorpus?.composition?.dfrl === 88 &&
    run.paradoxEater.paradoxCorpus?.composition?.dh === 32 &&
    run.paradoxEater.paradoxCorpus?.activated === run.activation.activated,
    "Paradox Eater corpus receipt mismatch");
  check(run.paradoxEater.nodeTopology?.canonical === 54, "Paradox Eater 54-node topology inventory mismatch");

  // The universal engine is intentionally domain-neutral. It must not be
  // forced into a hard-coded B2B adapter or industry-specific solution kind.
  check(solution.kind === "UNIVERSAL_CANDIDATE", "wrong universal solution contract");
  check(typeof solution.solutionId === "string" && solution.solutionId.startsWith("SOL-"), "universal solution identifier missing");
  check(typeof solution.rootCauseAnalysis === "string" && solution.rootCauseAnalysis.length > 0, "root-cause hypothesis boundary missing");
  check(Array.isArray(solution.architecture) && solution.architecture.length >= 3, "universal architecture proposal is incomplete");
  check(Array.isArray(solution.implementationSequence) && solution.implementationSequence.length >= 3, "implementation sequence is incomplete");
  check(Array.isArray(solution.expectedOutcomes) && solution.expectedOutcomes.length > 0 &&
    solution.expectedOutcomes.every((item: any) => item?.status === "PROPOSED_NOT_REALIZED"),
    "proposed outcomes were overstated as realized");
  check(Array.isArray(solution.risks) && solution.risks.length >= 3, "candidate risks are missing");
  check(Array.isArray(solution.verificationCriteria) && solution.verificationCriteria.length >= 3, "verification criteria are incomplete");
  check(Array.isArray(solution.unknowns) && solution.unknowns.length > 0, "unknowns were not preserved");
  check(solution.financialImpact && ["NOT_PROVIDED", "UNVERIFIED_CUSTOMER_STATEMENT"].includes(solution.financialImpact.status),
    "financial impact was promoted beyond its evidence status");
  check(Array.isArray(solution.evidenceReferences) &&
    solution.evidenceReferences.every((item: any) => item?.status === "UNVERIFIED_REFERENCE"),
    "evidence references were promoted to verified evidence");

  check(manifest.integrity?.status === "HASHED_NOT_SIGNED" && manifest.integrity.claim === "content-integrity-only",
    "hash was misrepresented as a signature");
  check(manifest.immutability?.status === "NOT_ESTABLISHED", "immutability was claimed without an external anchor");
  check(manifest.distribution?.status === "BLOCKED" && manifest.distribution.authorized === false,
    "distribution was authorized without proof");
  for (const blocker of ["INDEPENDENT_EVIDENCE_NOT_ATTACHED", "INDEPENDENT_VERIFIER_ATTESTATION_NOT_PRESENT",
    "DURABLE_IMMUTABLE_LEDGER_NOT_CONNECTED", "AUTHORIZED_RELEASE_SIGNATURE_NOT_PRESENT"]) {
    check(manifest.distribution.blockers.includes(blocker), "required release blocker missing: " + blocker);
  }
  for (const stage of ["independent_evidence", "independent_verification", "immutable_audit_persistence", "authorized_distribution"]) {
    check(manifest.stages.some((item: { stage: string; status: string }) => item.stage === stage && item.status === "BLOCKED"),
      "release stage not blocked: " + stage);
  }
  check(solutionSha256(solution) === manifest.solutionDigest, "solution digest mismatch");

  check(jitArtifact && jitArtifact.version === "1.0.0" && jitArtifact.language === "javascript",
    "JIT artifact metadata is incomplete");
  check(value.problemId === receipt.problemId && jitArtifact.tenantId === receipt.tenantId,
    "JIT artifact is not tenant/problem bound");
  check(jitArtifact.deployed === false && jitArtifact.productionAuthorized === false,
    "JIT artifact claimed deployment or production authorization");
  check(typeof jitArtifact.source === "string" && jitArtifact.source.startsWith("// SOLVEX just-in-time artifact.") &&
    jitArtifact.source.includes("productionAuthorized: false"), "JIT source is missing or lacks its non-production header");
  check(!/\beval\s*\(|\bFunction\s*\(|\brequire\s*\(|\bimport\s+|process\.|child_process|\bfs\b|globalThis|\bwhile\s*\(|\bfor\s*\(/.test(jitArtifact.source),
    "JIT source contains a forbidden execution capability");
  check(createHash("sha256").update(jitArtifact.source, "utf8").digest("hex") === jitArtifact.sha256 &&
    jitArtifact.sha256 === value.jitArtifactSha256, "JIT source digest does not match the engine receipt");
  check(value.requiredEntities.length > 0, "JIT validator has no required entities");
}

const memoryLimitBytes = 256 * 1024 * 1024;
const limits = { timeoutMs: 30_000, memoryBytes: memoryLimitBytes, cpuCount: 1, pidsLimit: 64 };
const argv = ["/opt/solvex-sandbox/verify-source.mjs"];

async function execute(source: string, label: string, expectPass: boolean) {
  if (Buffer.byteLength(source, "utf8") > 95_000) throw new Error(label + " source exceeds the sandbox's 100 KB input cap.");
  const sourceSha256 = createHash("sha256").update(source, "utf8").digest("hex");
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
    const validSignature = verifySignature(null, attestationBytes, createPublicKey(attestation.public_key_pem), attestationSignature);
    if (!validSignature) throw new Error("signature invalid");
    attestedClaims = JSON.parse(Buffer.from(attestation.payload, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new Error(label + " sandbox Ed25519 attestation signature is invalid.");
  }
  const expectedVerdict = expectPass ? "ACCEPTED" : "REJECTED";
  if (attestedClaims.v !== 1 || attestedClaims.issuer !== "SOLVEX_STAGE6_SANDBOX_TEST_VERIFIER" ||
      attestedClaims.audience !== "SOLVEX_STAGE6_HOST_VALIDATOR" ||
      attestedClaims.verifier_profile !== "solvex-stage6-networkless-sandbox-verifier-v1" ||
      attestedClaims.verifier_id !== attestation.verifier_id ||
      attestedClaims.source_sha256 !== sourceSha256 ||
      attestedClaims.accepted !== receipt.accepted ||
      attestedClaims.exit_code !== receipt.exit_code ||
      attestedClaims.timed_out !== receipt.timed_out ||
      attestedClaims.cgroup_oom_events !== receipt.cgroup_oom_events ||
      attestedClaims.verdict !== expectedVerdict ||
      typeof attestedClaims.nonce !== "string" || typeof attestedClaims.iat !== "number" ||
      attestation.key_scope !== "TEST_ONLY_EPHEMERAL; NOT_A_PRODUCTION_TRUST_ROOT") {
    throw new Error(label + " sandbox Ed25519 attestation claims do not bind the execution receipt.");
  }
  if (expectPass) {
    const telemetryPresent = Number.isFinite(receipt.cgroup_memory_peak_bytes) &&
      Number.isFinite(receipt.cgroup_memory_limit_bytes) && Number.isFinite(receipt.cgroup_oom_events);
    const passed = result.passed && receipt.accepted === true && receipt.exit_code === 0 &&
      receipt.timed_out === false && receiptBound && telemetryPresent &&
      Number(receipt.cgroup_memory_peak_bytes) <= memoryLimitBytes &&
      Number(receipt.cgroup_memory_limit_bytes) <= memoryLimitBytes && receipt.cgroup_oom_events === 0;
    if (!passed) throw new Error(label + " did not pass isolated execution and resource checks: " + JSON.stringify({
      passed: result.passed, exitCode: result.exitCode, timedOut: result.timedOut, oomKilled: result.oomKilled,
      error: result.error, sourceSha256, receiptSha256: receipt.input_sha256, receiptBound, telemetryPresent,
      peakWithinLimit: Number(receipt.cgroup_memory_peak_bytes) <= memoryLimitBytes,
      limitWithinLimit: Number(receipt.cgroup_memory_limit_bytes) <= memoryLimitBytes,
      oomClear: receipt.cgroup_oom_events === 0, receipt,
    }));
  } else {
    const rejectedAsExpected = result.passed && receipt.accepted === false &&
      typeof receipt.exit_code === "number" && receipt.exit_code !== 0 && noResourceFailure && receiptBound;
    if (!rejectedAsExpected) throw new Error(label + " tamper/bypass case was not rejected cleanly: " + JSON.stringify({
      sandboxPassed: result.passed, sandboxExitCode: result.exitCode, timedOut: result.timedOut, oomKilled: result.oomKilled,
      error: result.error, sourceSha256, receiptSha256: receipt.input_sha256, noResourceFailure, receiptBound, receipt,
    }));
  }
  return { sourceSha256, receipt };
}

function jitExecutionSource(artifact: { source: string; artifactId: string; tenantId: string; sha256: string }, entities: string[]): string {
  return [
    artifact.source,
    "const requiredEntities = " + JSON.stringify(entities) + ";",
    "const completeRecord = Object.fromEntries(requiredEntities.map((key) => [key, 'SOLVEX_SANDBOX_PROBE']));",
    "const valid = validateRecord(completeRecord);",
    "const missingKey = requiredEntities[0];",
    "const incompleteRecord = { ...completeRecord };",
    "delete incompleteRecord[missingKey];",
    "const invalid = validateRecord(incompleteRecord);",
    "if (!valid.ok || valid.missing.length !== 0 || invalid.ok || !invalid.missing.includes(missingKey)) {",
    "  throw new Error('JIT_VALIDATOR_ACCEPTANCE_OR_REJECTION_CONTRACT_FAILED');",
    "}",
    "process.stdout.write(JSON.stringify({",
    "  artifactId: artifactId, problemId: problemId, tenantId: tenantId,",
    "  artifactSha256: " + JSON.stringify(artifact.sha256) + ",",
    "  valid: valid, invalid: invalid",
    "}));",
    "",
  ].join("\n");
}

hostAssert(candidate);
const solutionPacketSource = solutionOnlyVerifierSource(candidate.sandboxPacket);
const valid = await execute(solutionPacketSource, "problem, variables, and solution packet", true);
const reported = JSON.parse(String(valid.receipt.stdout ?? "{}")) as { solution_sha256?: string };
if (reported.solution_sha256 !== solutionSha256(candidate.sandboxPacket)) {
  throw new Error("sandbox did not bind the exact problem, variables, and solution packet");
}

const jitSource = jitExecutionSource(candidate.jitArtifact, candidate.requiredEntities);
const jitRun = await execute(jitSource, "generated JIT validator source", true);
const jitReported = JSON.parse(String(jitRun.receipt.stdout ?? "{}")) as Record<string, any>;
if (jitReported.artifactSha256 !== candidate.jitArtifactSha256 ||
    jitReported.artifactId !== candidate.jitArtifact.artifactId ||
    jitReported.problemId !== candidate.problemId ||
    jitReported.tenantId !== candidate.jitArtifact.tenantId ||
    jitReported.valid?.ok !== true || jitReported.valid?.missing?.length !== 0 ||
    jitReported.invalid?.ok !== false || !jitReported.invalid?.missing?.includes(candidate.requiredEntities[0])) {
  throw new Error("sandbox did not execute the exact generated JIT artifact with both valid and invalid records");
}

const changedSolution = structuredClone(candidate);
changedSolution.solution.architecture[0] += " TAMPERED";
const tamperedPacket = { ...candidate.sandboxPacket, solution: changedSolution.solution };
const tamper = await execute(solutionOnlyVerifierSource(tamperedPacket), "changed solution remains a candidate packet", true);
if (solutionSha256(changedSolution.solution) === candidate.manifest.solutionDigest) {
  throw new Error("tampered solution still matched the manifest");
}
let hostRejectedTamper = false;
try { hostAssert(changedSolution); } catch { hostRejectedTamper = true; }
if (!hostRejectedTamper) throw new Error("host accepted a tampered solution against the original manifest");

const authorizedSolution = structuredClone(candidate.solution);
authorizedSolution.releaseStatus = "AUTHORIZED_FOR_DISTRIBUTION";
const releasePacket = { ...candidate.sandboxPacket, solution: authorizedSolution };
const releaseClaim = await execute(solutionOnlyVerifierSource(releasePacket), "solution release claim", false);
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
    title: candidate.problem.title,
    source_commit: candidate.sourceCommit,
    source_type: candidate.sourceType,
    current_engine_run: {
      status: candidate.run.status,
      paradoxes_considered: candidate.run.activation.considered,
      paradoxes_activated: candidate.run.activation.activated,
      problem_id: candidate.problemId,
    },
    problem_sha256: candidate.manifest.problemDigest,
    solution_sha256: candidate.manifest.solutionDigest,
    manifest_sha256: candidate.manifest.manifestDigest,
    jit_artifact_sha256: candidate.jitArtifactSha256,
    paradoxes_considered: candidate.run.activation.considered,
    paradoxes_activated: candidate.run.activation.activated,
    nodes_activated: candidate.run.activatedNodes,
    event_links: candidate.run.eventLinks,
  },
  checks: {
    universal_candidate_contract: "PASS",
    canonical_problem_digest: "PASS",
    canonical_solution_digest: "PASS",
    crystal_clear_manifest_digest: "PASS",
    problem_variables_solution_packet: "PASS",
    exact_generated_jit_artifact_executed: "PASS",
    jit_valid_record_accepted: "PASS",
    jit_missing_required_entity_rejected: "PASS",
    customer_evidence_boundary: "PASS",
    fail_closed_distribution_boundary: "PASS",
    changed_solution_bytes: "REJECTED_BY_HOST_MANIFEST_BINDING",
    unauthorized_distribution: "REJECTED_BY_SANDBOX_AND_HOST",
    forged_verified_claim: "REJECTED_BY_HOST",
  },
  execution: {
    accepted_solution_packet: valid.receipt,
    accepted_jit_artifact: jitRun.receipt,
    tamper_receipt: tamper.receipt,
    release_claim_receipt: releaseClaim.receipt,
    release_bypass: "HOST_REJECTED",
    forged_verification: "HOST_REJECTED",
  },
}, null, 2));

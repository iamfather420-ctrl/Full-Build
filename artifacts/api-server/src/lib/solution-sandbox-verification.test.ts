import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { solutionOnlyVerifierSource, solutionSha256, verifySolutionOnly, type SandboxPacket } from "./solution-sandbox-verification";

const packet: SandboxPacket = {
  variables: { unknowns: ["measured humidity"], requiredObservations: ["observation"] },
  problem: { title: "Humidity conflict", description: "No measurement protocol exists.", category: "operations" },
  solution: {
    kind: "UNIVERSAL_CANDIDATE",
    recommendation: "Keep the change reversible.",
    evidenceStatus: "CUSTOMER_SPECIFIC_EVIDENCE_NOT_ATTACHED",
    releaseStatus: "CANDIDATE_ONLY_REQUIRES_CUSTOMER_EVIDENCE_AND_HUMAN_REVIEW",
    expectedOutcomes: [{ statement: "A recorded before and after.", status: "PROPOSED_NOT_REALIZED" }],
  },
};

test("sandbox source contains the problem, variables, and solution, and not the engine receipt", () => {
  const source = solutionOnlyVerifierSource(packet);
  assert.match(source, /UNIVERSAL_CANDIDATE/);
  assert.match(source, /Humidity conflict/);
  assert.doesNotMatch(source, /tetherNetwork":/);
  const run = spawnSync(process.execPath, ["--input-type=module"], { input: source, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const reported = JSON.parse(run.stdout);
  assert.equal(reported.scope, "PROBLEM_SOLUTION_VARIABLES");
  assert.equal(reported.solution_sha256, solutionSha256(packet));
});

test("sandbox source rejects a solution that authorizes its own release", () => {
  const source = solutionOnlyVerifierSource({ ...packet, solution: { ...packet.solution, releaseStatus: "AUTHORIZED_FOR_DISTRIBUTION" } });
  const run = spawnSync(process.execPath, ["--input-type=module"], { input: source, encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /SOLUTION_SANDBOX_REJECTED/);
});

test("missing digest-pinned image does not count as verification when the in-service verifier is off", async () => {
  const previousImage = process.env.SOLVEX_SANDBOX_IMAGE;
  const previousVerifier = process.env.SOLVEX_SANDBOX_VERIFIER;
  delete process.env.SOLVEX_SANDBOX_IMAGE;
  process.env.SOLVEX_SANDBOX_VERIFIER = "off";
  try {
    const verdict = await verifySolutionOnly(packet);
    assert.equal(verdict.status, "SANDBOX_NOT_CONFIGURED");
    assert.equal(verdict.accepted, false);
    assert.equal(verdict.isolation, "NOT_RUN");
    assert.equal(verdict.factualVerification, "UNVERIFIED");
    assert.equal(verdict.releaseAuthorization, "BLOCKED");
    assert.equal(verdict.independentProof, false);
  } finally {
    if (previousImage === undefined) delete process.env.SOLVEX_SANDBOX_IMAGE;
    else process.env.SOLVEX_SANDBOX_IMAGE = previousImage;
    if (previousVerifier === undefined) delete process.env.SOLVEX_SANDBOX_VERIFIER;
    else process.env.SOLVEX_SANDBOX_VERIFIER = previousVerifier;
  }
});

test("the in-service Stage 6 verifier accepts only the solution and does not authorize release", async () => {
  const previousImage = process.env.SOLVEX_SANDBOX_IMAGE;
  delete process.env.SOLVEX_SANDBOX_IMAGE;
  try {
    const accepted = await verifySolutionOnly(packet);
    assert.equal(accepted.status, "ACCEPTED");
    assert.equal(accepted.terminal, "STAGE6_VERIFIER_IN_SERVICE");
    assert.equal(accepted.isolation, "KINETIC_SERVICE_PROCESS");
    assert.equal(accepted.factualVerification, "UNVERIFIED");
    assert.equal(accepted.releaseAuthorization, "BLOCKED");
    assert.equal(accepted.independentProof, false);
    assert.equal(accepted.solutionSha256, solutionSha256(packet));
    const rejected = await verifySolutionOnly({ ...packet, solution: { ...packet.solution, releaseStatus: "AUTHORIZED_FOR_DISTRIBUTION" } });
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.accepted, false);
    assert.equal(rejected.releaseAuthorization, "BLOCKED");
  } finally {
    if (previousImage === undefined) delete process.env.SOLVEX_SANDBOX_IMAGE;
    else process.env.SOLVEX_SANDBOX_IMAGE = previousImage;
  }
});

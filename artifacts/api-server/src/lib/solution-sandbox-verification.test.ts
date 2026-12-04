import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { solutionOnlyVerifierSource, solutionSha256, verifySolutionOnly } from "./solution-sandbox-verification";

const solution = {
  solutionKind: "B2B_CANDIDATE",
  recommendation: "Keep the change reversible.",
  evidenceStatus: "CUSTOMER_SPECIFIC_EVIDENCE_NOT_ATTACHED",
  releaseStatus: "CANDIDATE_ONLY_REQUIRES_CUSTOMER_EVIDENCE_AND_HUMAN_REVIEW",
};

test("sandbox source contains the solution and not the surrounding engine receipt", () => {
  const source = solutionOnlyVerifierSource(solution);
  assert.match(source, /B2B_CANDIDATE/);
  assert.doesNotMatch(source, /tetherNetwork":/);
  assert.doesNotMatch(source, /Late invoice customers are not in this payload/);
  const run = spawnSync(process.execPath, ["--input-type=module"], { input: source, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const reported = JSON.parse(run.stdout);
  assert.equal(reported.scope, "SOLUTION_ONLY");
  assert.equal(reported.solution_sha256, solutionSha256(solution));
});

test("sandbox source rejects a solution that authorizes its own release", () => {
  const source = solutionOnlyVerifierSource({ ...solution, releaseStatus: "AUTHORIZED_FOR_DISTRIBUTION" });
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
    const verdict = await verifySolutionOnly(solution);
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
    const accepted = await verifySolutionOnly(solution);
    assert.equal(accepted.status, "ACCEPTED");
    assert.equal(accepted.terminal, "STAGE6_VERIFIER_IN_SERVICE");
    assert.equal(accepted.isolation, "KINETIC_SERVICE_PROCESS");
    assert.equal(accepted.factualVerification, "UNVERIFIED");
    assert.equal(accepted.releaseAuthorization, "BLOCKED");
    assert.equal(accepted.independentProof, false);
    assert.equal(accepted.solutionSha256, solutionSha256(solution));
    const rejected = await verifySolutionOnly({ ...solution, releaseStatus: "AUTHORIZED_FOR_DISTRIBUTION" });
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.accepted, false);
    assert.equal(rejected.releaseAuthorization, "BLOCKED");
  } finally {
    if (previousImage === undefined) delete process.env.SOLVEX_SANDBOX_IMAGE;
    else process.env.SOLVEX_SANDBOX_IMAGE = previousImage;
  }
});

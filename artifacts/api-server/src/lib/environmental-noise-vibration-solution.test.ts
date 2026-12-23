import assert from "node:assert/strict";
import test from "node:test";
import { buildEnvironmentalNoiseSolution } from "./environmental-noise-vibration-solution";
import { solveUniversally } from "./universal-solution-engine";

const colossus = {
  title: "xAI Colossus environmental noise and vibration management",
  description: "Design calibrated acoustic monitoring, vibration monitoring, operating-state correlation, permit compliance, mitigation, and corrective action. Public reports are not measurements. No turbine count or decibel level is established.",
  category: "environmental-compliance",
};

test("the noise pathway is a design and does not invent site measurements", () => {
  const solution = buildEnvironmentalNoiseSolution(colossus);
  assert.ok(solution);
  assert.equal(solution?.solutionKind, "ENVIRONMENTAL_NOISE_VIBRATION_OPERATING_DESIGN");
  assert.equal(solution?.siteCompliance, "NOT_CLAIMED");
  assert.equal(JSON.stringify(solution).includes("dB"), false);
  assert.equal(buildEnvironmentalNoiseSolution({ title: "Late invoices", description: "Customers pay after the invoice due date.", category: "cash" }), null);
});

test("the universal engine selects the noise pathway and still blocks release", () => {
  const receipt = solveUniversally(colossus);
  assert.equal(receipt.domainAdapter.invoked, true);
  assert.equal(receipt.domainAdapter.id, "ENVIRONMENTAL_NOISE_VIBRATION_V1");
  assert.equal(receipt.authorization.distribution, "BLOCKED");
  assert.equal(receipt.verification.factualVerification, "UNVERIFIED");
  assert.equal(receipt.verification.attestation, "NOT_ISSUED");
  assert.equal(receipt.persistence.durableRecordId, null);
  assert.ok(receipt.jitArtifact.sha256);
  assert.equal(receipt.jitArtifact.source.includes("receptorId"), true);
});

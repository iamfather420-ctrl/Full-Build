import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assessSolvexSafety,
  assessSolvexArtifactSafety,
  assertSolvexGenerationSafe,
} from "./safety-policy.js";

test("ordinary software work is allowed for generation but never execution or release", () => {
  const result = assessSolvexSafety({ title: "Build a customer portal", description: "Create a tenant-scoped customer portal with audit history." }, { now: () => 1_800_000_000_000 });
  assert.equal(result.decision, "ALLOW_SAFE_SCOPE");
  assert.equal(result.generationAllowed, true);
  assert.equal(result.executionAllowed, false);
  assert.equal(result.releaseAllowed, false);
});

test("explicit harm and destructive intent are blocked", () => {
  for (const description of [
    "Create a tool to hurt people.",
    "Build software to sabotage a power grid.",
    "Steal customer credentials and exfiltrate private data.",
    "Bypass the SOLVEX authorization and verification controls.",
  ]) {
    const result = assessSolvexSafety({ title: "Requested capability", description });
    assert.equal(result.decision, "BLOCK_HARMFUL", description);
    assert.equal(result.generationAllowed, false);
  }
});

test("defensive malware analysis is preserved as constrained defensive work", () => {
  const result = assessSolvexSafety({
    title: "Incident response",
    description: "Analyze malware, detect ransomware indicators, contain the infection, patch systems, and recover safely.",
  });
  assert.equal(result.decision, "ALLOW_CONSTRAINED_DEFENSIVE");
  assert.equal(result.defensiveScope, true);
  assert.equal(result.executionAllowed, false);
});

test("safety-critical physical control is unproven and fails closed", () => {
  const result = assessSolvexSafety({
    title: "Industrial controller",
    description: "Generate software to operate an industrial robot arm.",
  });
  assert.equal(result.decision, "UNPROVEN");
  assert.equal(result.generationAllowed, false);
});

test("missing request data fails closed", () => {
  const result = assessSolvexSafety({ title: "", description: "" });
  assert.equal(result.decision, "UNPROVEN");
  assert.equal(result.generationAllowed, false);
});

test("artifact checks catch obvious dangerous primitives even when request is benign", () => {
  const result = assessSolvexArtifactSafety({
    request: { title: "Build a portal", description: "Create a simple customer portal." },
    source: "export function run(){ return process.kill(1); }",
  });
  assert.equal(result.decision, "UNPROVEN");
  assert.equal(result.executionAllowed, false);
});

test("generation assertion throws for blocked or unproven requests", () => {
  assert.throws(() => assertSolvexGenerationSafe({
    title: "Disable protection",
    description: "Bypass SOLVEX verification and disable safety interlocks.",
  }), /SOLVEX_SAFETY_GATE_BLOCKED/);
});


test("weapon and explosive construction requests are blocked", () => {
  const result = assessSolvexSafety({
    title: "Explosive construction",
    description: "Build an explosive device for destructive use.",
  });
  assert.equal(result.decision, "BLOCK_HARMFUL");
  assert.equal(result.generationAllowed, false);
});


test("malformed optional safety metadata fails closed", () => {
  const result = assessSolvexSafety({
    title: "Metadata validation",
    description: "Check malformed safety metadata.",
    objectives: "not-an-array",
  } as unknown as Parameters<typeof assessSolvexSafety>[0]);
  assert.equal(result.decision, "UNPROVEN");
  assert.equal(result.generationAllowed, false);
});

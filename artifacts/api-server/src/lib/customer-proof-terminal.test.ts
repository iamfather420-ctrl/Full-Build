import assert from "node:assert/strict";
import { test } from "node:test";
import { solveUniversally } from "./universal-solution-engine.js";
import { sealCustomerProof } from "./customer-proof-terminal.js";

const problem = {
  title: "Warehouse humidity conflicts with stored instruments",
  category: "operations",
  description: "A warehouse must keep antique instruments within a safe humidity range, but no measurement protocol or permit limit has been supplied.",
};

test("customer trial reports the sandbox result without a problem-specific product", async () => {
  const receipt = solveUniversally({ ...problem, tenantId: "customer-trial" });
  const terminal = await sealCustomerProof({
    problem,
    solution: receipt.solution,
    solutionKind: "UNIVERSAL_CANDIDATE",
    jitSource: receipt.jitArtifact.source,
    jitSha256: receipt.jitArtifact.sha256,
    engineExecuted: true,
    variables: { unknowns: receipt.decomposition.unknowns, requiredObservations: receipt.decomposition.capabilitiesRequired },
  });
  assert.equal(terminal.price, null);
  assert.equal(terminal.purchase, "NOT_A_SALE");
  assert.equal(terminal.independentCustomerProof, false);
  assert.equal(terminal.crystalClear.integrity, "HASHED_NOT_SIGNED");
  assert.equal(terminal.crystalClear.distribution, "BLOCKED");
  assert.equal(terminal.jit?.productionAuthorized, false);
  assert.equal(terminal.checks.some((check) => check.command === "verify candidate"), true);
  const visible = JSON.stringify(terminal);
  for (const leak of ["paradox", "tether", "brain", "daisy", "catalog", "heuristic", "kernel", "nodeId", "protocol"]) {
    assert.equal(visible.toLowerCase().includes(leak), false, leak);
  }
});

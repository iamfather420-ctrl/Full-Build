import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSapSaasIntegrationSolution } from "./sap-saas-solution.js";
import { solveUniversally } from "./universal-solution-engine.js";
import { sealCustomerProof } from "./customer-proof-terminal.js";

const problem = {
  title: "SAP On-Prem to vendor SaaS bidirectional integration",
  category: "B2B Enterprise SaaS",
  description: "Legacy SAP On-Prem ERP requires a bidirectional connector with versioned schema mapping, sales-order payload validation, delivery acknowledgement, idempotency, retries, timeout handling and recovery.",
};

test("customer trial is a Crystal Clear black box with proof and JIT only", async () => {
  const solution = buildSapSaasIntegrationSolution(problem);
  assert.ok(solution);
  const receipt = solveUniversally({ ...problem, tenantId: "customer-trial" });
  const terminal = await sealCustomerProof({
    problem,
    solution,
    solutionKind: solution.solutionKind,
    jitSource: receipt.jitArtifact.source,
    jitSha256: receipt.jitArtifact.sha256,
  });
  assert.equal(terminal.terminalStatus, "PROOF_PASSED");
  assert.equal(terminal.price, null);
  assert.equal(terminal.purchase, "NOT_A_SALE");
  assert.equal(terminal.independentCustomerProof, false);
  assert.equal(terminal.crystalClear.integrity, "HASHED_NOT_SIGNED");
  assert.equal(terminal.crystalClear.distribution, "BLOCKED");
  assert.equal(terminal.jit?.productionAuthorized, false);
  const visible = JSON.stringify(terminal);
  for (const leak of ["paradox", "tether", "brain", "daisy", "catalog", "heuristic", "kernel", "nodeId", "protocol"]) {
    assert.equal(visible.toLowerCase().includes(leak), false, leak);
  }
});

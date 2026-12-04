import { createCrystalClearManifest } from "./crystal-clear-gate";
import { executeGeneratedValidator } from "./universal-solution-engine";
import { runAcceptanceReceipt } from "./sap-saas-sandbox-runtime";
import { verifySolutionOnly } from "./solution-sandbox-verification";

export interface CustomerProofTerminal {
  contract: "SOLVEX_CUSTOMER_PROOF_TERMINAL_V1";
  role: "CUSTOMER_TRIAL";
  price: null;
  priced: false;
  purchase: "NOT_A_SALE";
  productionRelease: "BLOCKED";
  independentCustomerProof: false;
  liveCustomerSystemContacted: false;
  proves: "SANDBOX_BEHAVIOR_OF_THE_CANDIDATE";
  crystalClear: {
    schema: "solvex.crystal-clear.manifest.v1";
    problemDigest: string;
    solutionDigest: string;
    manifestDigest: string;
    integrity: "HASHED_NOT_SIGNED";
    distribution: "BLOCKED";
  };
  terminalStatus: "PROOF_PASSED" | "PROOF_FAILED";
  transcript: string[];
  checks: Array<{ command: string; passed: boolean; observed: string }>;
  adapterNodeExecution: {
    contract: "SOLVEX_DECLARED_NODE_EXECUTION_V1";
    basis: "EXPLICIT_DOMAIN_ADAPTER";
    edgeContract: "NOT_A_NEW_TETHER_PATHWAY";
    verification: "NOT_VERIFIED";
    releaseAuthorization: "BLOCKED";
    executedNodeIds: string[];
    nodes: Array<{ nodeId: string; disposition: string; executorStatus: string; executed: boolean; inputSha256: string; outputSha256: string }>;
  } | null;
  jit: { sha256: string; source: string; productionAuthorized: false } | null;
}

function completeRecord(source: string): Record<string, unknown> {
  const match = source.match(/export const entities = (\[[\s\S]*?\]);/);
  const entities = match ? JSON.parse(match[1]) as unknown : [];
  if (!Array.isArray(entities) || entities.some((item) => typeof item !== "string")) return {};
  return Object.fromEntries(entities.map((key) => [key, "present"]));
}

/** Customer-facing Crystal Clear view. The engine result stays behind this seal. */
export async function sealCustomerProof(input: {
  problem: { title: string; description: string; category: string };
  solution: unknown;
  solutionKind: string;
  jitSource: string;
  jitSha256: string;
  adapterNodeExecution?: {
    contract: "SOLVEX_DECLARED_NODE_EXECUTION_V1";
    basis: "EXPLICIT_DOMAIN_ADAPTER";
    edgeContract: "NOT_A_NEW_TETHER_PATHWAY";
    verification: "NOT_VERIFIED";
    releaseAuthorization: "BLOCKED";
    executedNodeIds: string[];
    nodes: Array<{ nodeId: string; disposition: string; executorStatus: string; executed: boolean; inputSha256: string; outputSha256: string; evidence?: unknown }>;
  };
}): Promise<CustomerProofTerminal> {
  const manifest = createCrystalClearManifest({ problem: input.problem, solution: input.solution });
  const checks: CustomerProofTerminal["checks"] = [];
  const lines = [
    "solvex proof-terminal",
    "crystal-clear black box",
    "trial  price=none  purchase=not-a-sale  live-systems=not-contacted",
  ];

  const sandbox = await verifySolutionOnly(input.solution);
  checks.push({
    command: "verify solution --scope solution-only",
    passed: sandbox.status === "ACCEPTED",
    observed: `${sandbox.status} sha256=${sandbox.solutionSha256}`,
  });
  lines.push("$ verify solution --scope solution-only", `  ${sandbox.status} ${sandbox.solutionSha256}`);

  if (input.solutionKind === "B2B_SAP_ON_PREM_SAAS_BIDIRECTIONAL_CONNECTOR") {
    const acceptance = runAcceptanceReceipt();
    const failed = acceptance.cases.filter((item) => !item.passed);
    checks.push({
      command: "run connector-sandbox",
      passed: failed.length === 0 && acceptance.externalSystemsContacted === false,
      observed: `${acceptance.cases.length - failed.length}/${acceptance.cases.length} passed; externalSystemsContacted=false`,
    });
    lines.push("$ run connector-sandbox", `  ${acceptance.cases.length - failed.length}/${acceptance.cases.length} passed`);
  }

  if (input.solutionKind === "B2B_SAP_ON_PREM_SAAS_BIDIRECTIONAL_CONNECTOR") {
    const expectedNodeIds = ["DN-45", "DN-46", "DN-47", "DN-48", "DN-54"];
    const execution = input.adapterNodeExecution;
    const executed = execution?.executedNodeIds ?? [];
    const missing = expectedNodeIds.filter((nodeId) => !executed.includes(nodeId));
    const passed = missing.length === 0;
    checks.push({
      command: "execute SAP domain-adapter nodes",
      passed,
      observed: passed ? expectedNodeIds.join(",") : `missing=${missing.join(",")}`,
    });
    lines.push("$ execute SAP domain-adapter nodes", passed ? `  executed=${expectedNodeIds.join(",")}` : `  blocked missing=${missing.join(",")}`);
  }

  let emptyFailed = false;
  let completePassed = false;
  try {
    const empty = executeGeneratedValidator(input.jitSource, {});
    const complete = executeGeneratedValidator(input.jitSource, completeRecord(input.jitSource));
    emptyFailed = empty.ok === false && empty.missing.length > 0;
    completePassed = complete.ok === true && complete.missing.length === 0;
    checks.push({ command: "execute jit --empty", passed: emptyFailed, observed: empty.ok ? "accepted-empty" : `missing=${empty.missing.join(",")}` });
    checks.push({ command: "execute jit --complete", passed: completePassed, observed: complete.ok ? "ok" : `missing=${complete.missing.join(",")}` });
    lines.push("$ execute jit --empty", `  ${empty.ok ? "accepted-empty" : "rejected " + empty.missing.join(",")}`);
    lines.push("$ execute jit --complete", `  ${complete.ok ? "ok" : "rejected " + complete.missing.join(",")}`);
  } catch (error) {
    const observed = error instanceof Error ? error.message : "JIT_EXECUTION_REFUSED";
    checks.push({ command: "execute jit", passed: false, observed });
    lines.push("$ execute jit", `  ${observed}`);
  }

  const passed = checks.every((check) => check.passed);
  lines.push(
    passed ? "$ deliver jit" : "$ deliver jit --refused",
    passed ? `  ${input.jitSha256}` : "  proof did not pass",
    `crystal-clear ${manifest.manifestDigest}`,
    "distribution=BLOCKED  independent-customer-proof=false",
  );

  return {
    contract: "SOLVEX_CUSTOMER_PROOF_TERMINAL_V1",
    role: "CUSTOMER_TRIAL",
    price: null,
    priced: false,
    purchase: "NOT_A_SALE",
    productionRelease: "BLOCKED",
    independentCustomerProof: false,
    liveCustomerSystemContacted: false,
    proves: "SANDBOX_BEHAVIOR_OF_THE_CANDIDATE",
    crystalClear: {
      schema: manifest.schema,
      problemDigest: manifest.problemDigest,
      solutionDigest: manifest.solutionDigest,
      manifestDigest: manifest.manifestDigest,
      integrity: manifest.integrity.status,
      distribution: manifest.distribution.status,
    },
    terminalStatus: passed ? "PROOF_PASSED" : "PROOF_FAILED",
    transcript: lines,
    checks,
    adapterNodeExecution: input.adapterNodeExecution ? {
      contract: input.adapterNodeExecution.contract,
      basis: input.adapterNodeExecution.basis,
      edgeContract: input.adapterNodeExecution.edgeContract,
      verification: input.adapterNodeExecution.verification,
      releaseAuthorization: input.adapterNodeExecution.releaseAuthorization,
      executedNodeIds: input.adapterNodeExecution.executedNodeIds,
      nodes: input.adapterNodeExecution.nodes.map(({ nodeId, disposition, executorStatus, executed, inputSha256, outputSha256 }) => ({
        nodeId, disposition, executorStatus, executed, inputSha256, outputSha256,
      })),
    } : null,
    jit: passed ? { sha256: input.jitSha256, source: input.jitSource, productionAuthorized: false } : null,
  };
}

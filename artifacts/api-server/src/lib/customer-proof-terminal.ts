import { createCrystalClearManifest } from "./crystal-clear-gate";
import { executeGeneratedValidator } from "./universal-solution-engine";
import { verifySolutionOnly, type SandboxPacket } from "./solution-sandbox-verification";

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
  solution: Record<string, unknown>;
  solutionKind: string;
  jitSource: string;
  jitSha256: string;
  engineExecuted: boolean;
  variables: SandboxPacket["variables"];
}): Promise<CustomerProofTerminal> {
  const manifest = createCrystalClearManifest({ problem: input.problem, solution: input.solution });
  const checks: CustomerProofTerminal["checks"] = [];
  const lines = [
    "solvex proof-terminal",
    "crystal-clear black box",
    "trial  price=none  purchase=not-a-sale  live-systems=not-contacted",
  ];

  if (!input.engineExecuted) {
    checks.push({ command: "confirm engine execution", passed: false, observed: "not-executed" });
    lines.push("$ confirm engine execution", "  not-executed");
  }

  const sandbox = input.engineExecuted
    ? await verifySolutionOnly({ variables: input.variables, problem: input.problem, solution: input.solution })
    : null;
  checks.push({
    command: "verify candidate",
    passed: sandbox?.status === "ACCEPTED",
    observed: sandbox ? `${sandbox.status} sha256=${sandbox.solutionSha256}` : "not-run",
  });
  lines.push("$ verify candidate", sandbox ? `  ${sandbox.status} ${sandbox.solutionSha256}` : "  not-run");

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
    jit: passed ? { sha256: input.jitSha256, source: input.jitSource, productionAuthorized: false } : null,
  };
}

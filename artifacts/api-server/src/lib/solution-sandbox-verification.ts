import { createHash } from "node:crypto";
import { IsolatedExecutionSandbox } from "../../../../src/security/IsolatedExecutionSandbox";

export interface SolutionSandboxVerdict {
  scope: "SOLUTION_ONLY";
  terminal: "STAGE6_NETWORKLESS_SANDBOX";
  status: "ACCEPTED" | "REJECTED" | "SANDBOX_NOT_CONFIGURED" | "SANDBOX_FAILED";
  accepted: boolean;
  solutionSha256: string;
  sandboxInputSha256: string | null;
  factualVerification: "UNVERIFIED";
  releaseAuthorization: "BLOCKED";
  independentProof: false;
  reason: string | null;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

export function solutionSha256(solution: unknown): string {
  return createHash("sha256").update(canonicalJson(solution), "utf8").digest("hex");
}

/** Checker source whose only embedded payload is the solution object. */
export function solutionOnlyVerifierSource(solution: unknown): string {
  return [
    'import { createHash } from "node:crypto";',
    `const solution = ${JSON.stringify(solution)};`,
    "function canonicalJson(value) {",
    '  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";',
    '  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";',
    '  return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";',
    "}",
    'function check(condition, message) { if (!condition) throw new Error("SOLUTION_SANDBOX_REJECTED: " + message); }',
    'check(solution && typeof solution === "object" && !Array.isArray(solution), "solution must be one object");',
    'for (const extra of ["paradoxEater", "tetherNetwork", "crystalClear", "universalEngine", "catalogExecution", "adapterNodeExecution", "problem", "input", "manifest", "run"]) {',
    '  check(!(extra in solution), "sandbox input included non-solution field " + extra);',
    "}",
    'if (typeof solution.releaseStatus === "string") check(/CANDIDATE|BLOCKED|NOT_|REQUIRES/.test(solution.releaseStatus) && !/^AUTHORIZED/.test(solution.releaseStatus), "release claim is not a candidate");',
    'if (typeof solution.evidenceStatus === "string") check(!/\\bVERIFIED\\b/.test(solution.evidenceStatus) || /\\bNOT\\b|NOT_/.test(solution.evidenceStatus), "evidence claim overreaches");',
    'if (Array.isArray(solution.expectedOutcomes)) for (const item of solution.expectedOutcomes) check(item && item.status === "PROPOSED_NOT_REALIZED", "outcome was marked realized");',
    'const solution_sha256 = createHash("sha256").update(canonicalJson(solution), "utf8").digest("hex");',
    'process.stdout.write(JSON.stringify({ scope: "SOLUTION_ONLY", solution_sha256 }));',
    "",
  ].join("\n");
}

function closed(status: SolutionSandboxVerdict["status"], solution: unknown, reason: string | null, sandboxInputSha256: string | null = null): SolutionSandboxVerdict {
  return {
    scope: "SOLUTION_ONLY",
    terminal: "STAGE6_NETWORKLESS_SANDBOX",
    status,
    accepted: status === "ACCEPTED",
    solutionSha256: solutionSha256(solution),
    sandboxInputSha256,
    factualVerification: "UNVERIFIED",
    releaseAuthorization: "BLOCKED",
    independentProof: false,
    reason,
  };
}

export async function verifySolutionOnly(solution: unknown): Promise<SolutionSandboxVerdict> {
  const image = process.env.SOLVEX_SANDBOX_IMAGE ?? "";
  if (!/@sha256:[a-f0-9]{64}$/i.test(image)) {
    return closed("SANDBOX_NOT_CONFIGURED", solution, "A digest-pinned Stage 6 sandbox image is not configured.");
  }
  const source = solutionOnlyVerifierSource(solution);
  let result;
  try {
    result = await IsolatedExecutionSandbox.execute(image, ["/opt/solvex-sandbox/verify-source.mjs"], source, {
      timeoutMs: 30_000,
      memoryBytes: 256 * 1024 * 1024,
      cpuCount: 1,
      pidsLimit: 64,
    });
  } catch (error) {
    return closed("SANDBOX_FAILED", solution, error instanceof Error ? error.message : "sandbox execution failed");
  }
  let receipt: { accepted?: boolean; input_sha256?: string; stdout?: string };
  try {
    receipt = JSON.parse(result.output.trim()) as { accepted?: boolean; input_sha256?: string; stdout?: string };
  } catch {
    return closed("SANDBOX_FAILED", solution, result.error ?? "Sandbox did not return a receipt.");
  }
  if (receipt.accepted !== true || !result.passed) {
    return closed("REJECTED", solution, "Stage 6 sandbox rejected the solution object.", typeof receipt.input_sha256 === "string" ? receipt.input_sha256 : null);
  }
  let reported = "";
  try {
    reported = String(JSON.parse(receipt.stdout ?? "{}").solution_sha256 ?? "");
  } catch {
    reported = "";
  }
  if (reported !== solutionSha256(solution)) {
    return closed("REJECTED", solution, "Sandbox solution hash does not match the solution the engine submitted.", receipt.input_sha256 ?? null);
  }
  return closed("ACCEPTED", solution, null, receipt.input_sha256 ?? null);
}

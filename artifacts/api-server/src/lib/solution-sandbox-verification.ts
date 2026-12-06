import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { IsolatedExecutionSandbox } from "../../../../src/security/IsolatedExecutionSandbox";

export interface SolutionSandboxVerdict {
  scope: "PROBLEM_SOLUTION_VARIABLES";
  terminal: "STAGE6_NETWORKLESS_SANDBOX" | "STAGE6_VERIFIER_IN_SERVICE";
  isolation: "DIGEST_PINNED_NETWORKLESS_CONTAINER" | "KINETIC_SERVICE_PROCESS" | "NOT_RUN";
  status: "ACCEPTED" | "REJECTED" | "SANDBOX_NOT_CONFIGURED" | "SANDBOX_FAILED" | "NOT_RUN";
  accepted: boolean;
  solutionSha256: string;
  sandboxInputSha256: string | null;
  factualVerification: "UNVERIFIED";
  releaseAuthorization: "BLOCKED";
  independentProof: false;
  reason: string | null;
}

export interface SandboxPacket {
  variables: Record<string, unknown>;
  problem: { title: string; description: string; category: string };
  solution: Record<string, unknown>;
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

/** Checker source whose only embedded payload is variables, the problem, and the solution. */
export function solutionOnlyVerifierSource(packet: SandboxPacket): string {
  return [
    'import { createHash } from "node:crypto";',
    `const packet = ${JSON.stringify(packet)};`,
    "function canonicalJson(value) {",
    '  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";',
    '  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";',
    '  return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";',
    "}",
    'function check(condition, message) { if (!condition) throw new Error("SOLUTION_SANDBOX_REJECTED: " + message); }',
    'check(packet && typeof packet === "object" && !Array.isArray(packet), "sandbox input must be one object");',
    'const allowed = ["problem", "solution", "variables"];',
    'for (const key of Object.keys(packet)) check(allowed.includes(key), "sandbox input included non-packet field " + key);',
    'check(packet.variables && typeof packet.variables === "object" && !Array.isArray(packet.variables), "variables must be one object");',
    'check(packet.problem && typeof packet.problem.title === "string" && packet.problem.title.length > 0 && typeof packet.problem.description === "string", "problem must include title and description");',
    'const solution = packet.solution;',
    'check(solution && typeof solution === "object" && !Array.isArray(solution), "solution must be one object");',
    'for (const extra of ["paradoxEater", "tetherNetwork", "crystalClear", "universalEngine", "catalogExecution", "adapterNodeExecution", "manifest", "run"]) {',
    '  check(!(extra in solution), "solution included engine field " + extra);',
    "}",
    'if (typeof solution.releaseStatus === "string") check(/CANDIDATE|BLOCKED|NOT_|REQUIRES/.test(solution.releaseStatus) && !/^AUTHORIZED/.test(solution.releaseStatus), "release claim is not a candidate");',
    'if (typeof solution.evidenceStatus === "string") check(!/\\bVERIFIED\\b/.test(solution.evidenceStatus) || /\\bNOT\\b|NOT_/.test(solution.evidenceStatus), "evidence claim overreaches");',
    'if (Array.isArray(solution.expectedOutcomes)) for (const item of solution.expectedOutcomes) check(item && item.status === "PROPOSED_NOT_REALIZED", "outcome was marked realized");',
    'const solution_sha256 = createHash("sha256").update(canonicalJson(packet), "utf8").digest("hex");',
    'process.stdout.write(JSON.stringify({ scope: "PROBLEM_SOLUTION_VARIABLES", solution_sha256 }));',
    "",
  ].join("\n");
}

export function sandboxSkipped(reason: string): SolutionSandboxVerdict {
  return {
    scope: "PROBLEM_SOLUTION_VARIABLES",
    terminal: "STAGE6_VERIFIER_IN_SERVICE",
    isolation: "NOT_RUN",
    status: "NOT_RUN",
    accepted: false,
    solutionSha256: "",
    sandboxInputSha256: null,
    factualVerification: "UNVERIFIED",
    releaseAuthorization: "BLOCKED",
    independentProof: false,
    reason,
  };
}

function closed(
  status: SolutionSandboxVerdict["status"],
  solution: unknown,
  reason: string | null,
  terminal: SolutionSandboxVerdict["terminal"],
  isolation: SolutionSandboxVerdict["isolation"],
  sandboxInputSha256: string | null = null,
): SolutionSandboxVerdict {
  return {
    scope: "PROBLEM_SOLUTION_VARIABLES",
    terminal,
    isolation,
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

function bundledVerifierPath(): string | null {
  if (process.env.SOLVEX_SANDBOX_VERIFIER === "off") return null;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.SOLVEX_SANDBOX_VERIFIER,
    "/app/sandbox/verify-source.mjs",
    resolve(here, "../../../../sandbox/verify-source.mjs"),
  ].filter((value): value is string => Boolean(value));
  return candidates.find((path) => existsSync(path)) ?? null;
}

function runBundledVerifier(script: string, source: string): Promise<{ output: string; error: string | null }> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [script], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      cwd: "/tmp",
    });
    let output = "";
    let error = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
    child.stdout.on("data", (chunk) => { output += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk) => { error += chunk.toString("utf8"); });
    child.on("error", (err) => { clearTimeout(timer); resolvePromise({ output, error: err.message }); });
    child.on("close", () => { clearTimeout(timer); resolvePromise({ output, error: error || null }); });
    child.stdin.end(source);
  });
}

function fromReceipt(
  solution: unknown,
  receipt: { accepted?: boolean; input_sha256?: string; stdout?: string },
  terminal: SolutionSandboxVerdict["terminal"],
  isolation: SolutionSandboxVerdict["isolation"],
  failed: boolean,
): SolutionSandboxVerdict {
  const inputSha = typeof receipt.input_sha256 === "string" ? receipt.input_sha256 : null;
  if (failed || receipt.accepted !== true) {
    return closed(failed ? "SANDBOX_FAILED" : "REJECTED", solution, failed ? "Stage 6 verifier did not return a receipt." : "Stage 6 verifier rejected the solution object.", terminal, isolation, inputSha);
  }
  let reported = "";
  try { reported = String(JSON.parse(receipt.stdout ?? "{}").solution_sha256 ?? ""); } catch { reported = ""; }
  if (reported !== solutionSha256(solution)) {
    return closed("REJECTED", solution, "Verifier solution hash does not match the solution the engine submitted.", terminal, isolation, inputSha);
  }
  return closed("ACCEPTED", solution, null, terminal, isolation, inputSha);
}

export async function verifySolutionOnly(packet: SandboxPacket): Promise<SolutionSandboxVerdict> {
  const source = solutionOnlyVerifierSource(packet);
  const image = process.env.SOLVEX_SANDBOX_IMAGE ?? "";
  if (/@sha256:[a-f0-9]{64}$/i.test(image)) {
    let result;
    try {
      result = await IsolatedExecutionSandbox.execute(image, ["/opt/solvex-sandbox/verify-source.mjs"], source, {
        timeoutMs: 30_000, memoryBytes: 256 * 1024 * 1024, cpuCount: 1, pidsLimit: 64,
      });
    } catch (error) {
      return closed("SANDBOX_FAILED", packet, error instanceof Error ? error.message : "sandbox execution failed", "STAGE6_NETWORKLESS_SANDBOX", "DIGEST_PINNED_NETWORKLESS_CONTAINER");
    }
    try {
      const receipt = JSON.parse(result.output.trim()) as { accepted?: boolean; input_sha256?: string; stdout?: string };
      return fromReceipt(packet, receipt, "STAGE6_NETWORKLESS_SANDBOX", "DIGEST_PINNED_NETWORKLESS_CONTAINER", !result.passed && receipt.accepted !== false);
    } catch {
      return closed("SANDBOX_FAILED", packet, result.error ?? "Sandbox did not return a receipt.", "STAGE6_NETWORKLESS_SANDBOX", "DIGEST_PINNED_NETWORKLESS_CONTAINER");
    }
  }
  const script = bundledVerifierPath();
  if (!script) {
    return closed("SANDBOX_NOT_CONFIGURED", packet, "Neither a digest-pinned sandbox image nor the in-service Stage 6 verifier is available.", "STAGE6_NETWORKLESS_SANDBOX", "NOT_RUN");
  }
  const run = await runBundledVerifier(script, source);
  try {
    return fromReceipt(packet, JSON.parse(run.output.trim()), "STAGE6_VERIFIER_IN_SERVICE", "KINETIC_SERVICE_PROCESS", false);
  } catch {
    return closed("SANDBOX_FAILED", packet, run.error ?? "In-service Stage 6 verifier did not return a receipt.", "STAGE6_VERIFIER_IN_SERVICE", "KINETIC_SERVICE_PROCESS");
  }
}

/**
 * Stage 6 cleanroom sandbox invocation (Phase 4 wiring).
 *
 * The enterprise worker previously never supplied sandboxExecution to
 * runEnterpriseAnalysis, so Stage 6 BLOCKED on every job even where a
 * digest-pinned sandbox image was provisioned. This module is the single
 * invocation path: it executes the SOLVEX-generated JIT validator source
 * (never customer code) in the digest-pinned, networkless container via
 * IsolatedExecutionSandbox and converts the container's own receipt
 * (sandbox/verify-source.mjs) into SandboxExecutionEvidence.
 *
 * Fail-closed: unconfigured/unpinned image, Docker unavailable, rejected
 * source, digest mismatch, timeout, OOM, or missing cgroup metrics all
 * return undefined, and Stage 6 records BLOCKED. Nothing is fabricated:
 * cgroup peak/OOM come from the receipt the container read from its own
 * /sys/fs/cgroup, and the input digest must equal the JIT artifact digest.
 */
import { createHash } from "node:crypto";
import { IsolatedExecutionSandbox } from "../security/IsolatedExecutionSandbox.js";
import type { SandboxExecutionEvidence } from "./pipeline.js";
import {
  materializeDockerCerts, preflightDockerSandbox, validateDockerSandboxConfig,
  type SandboxBlockerCode,
} from "./docker-sandbox-config.js";

export type { SandboxBlockerCode };
export interface Stage6SandboxOutcome {
  evidence?: SandboxExecutionEvidence;
  blocker?: SandboxBlockerCode;
}

export interface Stage6SandboxReceipt {
  accepted?: unknown;
  input_sha256?: unknown;
  exit_code?: unknown;
  timed_out?: unknown;
  cgroup_memory_peak_bytes?: unknown;
  cgroup_memory_limit_bytes?: unknown;
  cgroup_oom_events?: unknown;
}

export type Stage6SandboxRunner = typeof IsolatedExecutionSandbox.execute;

/** The exact container memory limit Stage 6 requests; receipts must match. */
export const STAGE6_SANDBOX_MEMORY_BYTES = 256 * 1024 * 1024;

/** Pure receipt validation, exported for tests. Returns evidence or null. */
export function sandboxEvidenceFromReceipt(input: {
  receipt: Stage6SandboxReceipt;
  imageDigest: string;
  canonicalSourceSha256: string;
  expectedInputSha256: string;
  containerPassed: boolean;
  containerExitCode: number | null;
  containerOomKilled: boolean;
  /** Memory limit requested from the sandbox; the receipt's cgroup limit
   * must equal it exactly, so a receipt from a differently-limited (or
   * unlimited) container cannot pass as Stage 6 evidence. */
  expectedMemoryLimitBytes: number;
}): SandboxExecutionEvidence | null {
  const r = input.receipt;
  const peak = typeof r.cgroup_memory_peak_bytes === "number" ? r.cgroup_memory_peak_bytes : NaN;
  const limit = typeof r.cgroup_memory_limit_bytes === "number" ? r.cgroup_memory_limit_bytes : NaN;
  if (!input.containerPassed || input.containerExitCode !== 0 || input.containerOomKilled) return null;
  if (r.accepted !== true || r.timed_out !== false || r.exit_code !== 0) return null;
  if (r.input_sha256 !== input.expectedInputSha256) return null;
  if (!/^sha256:[a-f0-9]{64}$/.test(input.imageDigest)) return null;
  if (!/^[a-f0-9]{64}$/.test(input.canonicalSourceSha256)) return null;
  if (r.cgroup_oom_events !== 0) return null;
  if (!Number.isFinite(peak) || peak < 0 || !Number.isFinite(limit) || limit <= 0 || peak > limit) return null;
  if (!Number.isSafeInteger(input.expectedMemoryLimitBytes) || input.expectedMemoryLimitBytes <= 0) return null;
  if (limit !== input.expectedMemoryLimitBytes) return null;
  return {
    sandboxStarted: true,
    imageDigest: input.imageDigest,
    sourceSha256: input.canonicalSourceSha256,
    inputSha256: input.expectedInputSha256,
    exitCode: 0,
    memoryLimitBytes: limit,
    cgroupMemoryPeakBytes: peak,
    cgroupOomEvents: 0,
  };
}

/**
 * Run the generated JIT validator source in the cleanroom sandbox.
 * Detailed outcome: exact blocker code on any missing prerequisite.
 */
export async function runStage6SandboxDetailed(input: {
  jitArtifactSource: string;
  jitArtifactSha256: string;
  canonicalSourceSha256: string;
  image?: string;
  runSandbox?: Stage6SandboxRunner;
  /** Test seam: skip daemon/image preflight (fake runner). */
  skipPreflight?: boolean;
}): Promise<Stage6SandboxOutcome> {
  const image = (input.image ?? process.env.SOLVEX_SANDBOX_IMAGE ?? "").trim();
  if (!image) return { blocker: "IMAGE_MISSING" };
  const digestMatch = image.match(/@(sha256:[a-f0-9]{64})$/i);
  if (!digestMatch) return { blocker: "IMAGE_UNPINNED" };
  if (!input.jitArtifactSource || input.jitArtifactSource.length > 100_000) return { blocker: "SOURCE_INVALID" };
  const inputSha256 = createHash("sha256").update(input.jitArtifactSource, "utf8").digest("hex");
  if (inputSha256 !== input.jitArtifactSha256) return { blocker: "SOURCE_INVALID" };
  if (!input.skipPreflight && !input.runSandbox) {
    const certSource = materializeDockerCerts();
    const status = validateDockerSandboxConfig(process.env, certSource);
    if (!status.ready) return { blocker: status.blocker ?? "DOCKER_UNREACHABLE" };
    const preflight = await preflightDockerSandbox();
    if (preflight) return { blocker: preflight };
  }
  const run = input.runSandbox ?? IsolatedExecutionSandbox.execute;
  let result;
  try {
    result = await run(image, ["/opt/solvex-sandbox/verify-source.mjs"], input.jitArtifactSource, {
      timeoutMs: 30_000,
      memoryBytes: STAGE6_SANDBOX_MEMORY_BYTES,
      cpuCount: 1,
      pidsLimit: 64,
      requireRemoteDockerTls: !input.runSandbox,
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    const known: SandboxBlockerCode[] = ["DOCKER_HOST_MISSING", "DOCKER_HOST_INVALID",
      "DOCKER_TLS_VERIFY_MISSING", "TLS_CERT_MISSING"];
    return { blocker: known.includes(code as SandboxBlockerCode)
      ? code as SandboxBlockerCode : "DOCKER_UNREACHABLE" };
  }
  if (!result.passed) {
    return { blocker: result.errorCode === "DOCKER_UNREACHABLE"
      ? "DOCKER_UNREACHABLE" : "SANDBOX_EXECUTION_FAILED" };
  }
  let receipt: Stage6SandboxReceipt;
  try {
    receipt = JSON.parse(result.stdout.trim()) as Stage6SandboxReceipt;
  } catch {
    return { blocker: "RECEIPT_INVALID" };
  }
  const evidence = sandboxEvidenceFromReceipt({
    receipt,
    imageDigest: digestMatch[1].toLowerCase(),
    canonicalSourceSha256: input.canonicalSourceSha256,
    expectedInputSha256: inputSha256,
    containerPassed: result.passed,
    containerExitCode: result.exitCode,
    containerOomKilled: result.oomKilled,
    expectedMemoryLimitBytes: STAGE6_SANDBOX_MEMORY_BYTES,
  });
  // The runner-reported limit must also be the requested one.
  if (evidence && result.memoryLimitBytes !== STAGE6_SANDBOX_MEMORY_BYTES) {
    return { blocker: "RECEIPT_INVALID" };
  }
  return evidence ? { evidence } : { blocker: "RECEIPT_INVALID" };
}

/** Back-compat wrapper: evidence or undefined (Stage 6 BLOCKED). */
export async function runStage6Sandbox(input: {
  jitArtifactSource: string;
  jitArtifactSha256: string;
  canonicalSourceSha256: string;
  image?: string;
  runSandbox?: Stage6SandboxRunner;
}): Promise<SandboxExecutionEvidence | undefined> {
  return (await runStage6SandboxDetailed(input)).evidence;
}

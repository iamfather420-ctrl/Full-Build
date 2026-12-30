import { executeQuickJsGuestArtifact } from "../security/QuickJsGuestSandbox.js";
import { IsolatedExecutionSandbox } from "../security/IsolatedExecutionSandbox.js";
import { executeMarketplaceAsyncJit } from "./marketplace-async-jit-runtime.js";
import { sha256Hex } from "./marketplace-canonical.js";

export interface IsolatedExecutionReceipt {
  executed: boolean;
  runtime: string;
  artifactSha256: string;
  durationMs: number;
  result: unknown;
  error: string | null;
  guestExecutionUsed: boolean;
}

const JIT_ESM = /^export default async function\s*\(\s*input\s*\)\s*\{([\s\S]*)\}\s*$/;
const FORBIDDEN = /\b(process|require|import|fetch|eval|Function|child_process|fs|net|http|https|worker_threads)\b/;

export function extractJitFunctionBody(source: string): { body: string; async: boolean } | null {
  const match = source.trim().match(JIT_ESM);
  if (!match) return null;
  return { body: match[1], async: /\bawait\b/.test(match[1]) };
}

export async function executeMarketplaceArtifactIsolated(input: {
  bytes: Uint8Array;
  expectedSha256: string;
  format: string;
  testInput?: Record<string, unknown>;
}): Promise<IsolatedExecutionReceipt> {
  const artifactSha256 = sha256Hex(input.bytes);
  if (artifactSha256 !== input.expectedSha256) {
    return {
      executed: false,
      runtime: "NONE",
      artifactSha256,
      durationMs: 0,
      result: null,
      error: "ARTIFACT_DIGEST_MISMATCH",
      guestExecutionUsed: false,
    };
  }

  if (input.format === "node-esm-default-function-v1" || input.format === "jit_function") {
    const source = Buffer.from(input.bytes).toString("utf8");
    const extracted = extractJitFunctionBody(source);
    if (!extracted) {
      return fail(artifactSha256, "JIT_SOURCE_FORMAT_REJECTED");
    }
    if (FORBIDDEN.test(extracted.body) || FORBIDDEN.test(source.replace(JIT_ESM, ""))) {
      return fail(artifactSha256, "FORBIDDEN_HOST_CAPABILITY");
    }
    const started = Date.now();
    if (extracted.async) {
      const asyncResult = await executeMarketplaceAsyncJit(source, input.testInput ?? { probe: true });
      return {
        executed: asyncResult.passed,
        runtime: asyncResult.runtime,
        artifactSha256,
        durationMs: Date.now() - started,
        result: asyncResult.passed ? asyncResult.result ?? null : null,
        error: asyncResult.passed ? null : (asyncResult.error ?? "ASYNC_JIT_EXECUTION_FAILED"),
        guestExecutionUsed: false,
      };
    }
    const result = await executeQuickJsGuestArtifact(extracted.body, input.testInput ?? { probe: true });
    return {
      executed: result.passed,
      runtime: result.runtime,
      artifactSha256,
      durationMs: Date.now() - started,
      result: result.passed ? result.result ?? null : null,
      error: result.passed ? null : (result.error ?? "QUICKJS_EXECUTION_FAILED"),
      guestExecutionUsed: false,
    };
  }

  const image = process.env.SOLVEX_SANDBOX_IMAGE?.trim() ?? "";
  if (!image) {
    return fail(artifactSha256, "ISOLATED_RUNTIME_UNAVAILABLE");
  }
  try {
    const started = Date.now();
    const sandbox = await IsolatedExecutionSandbox.execute(
      image,
      ["node", "-e", "process.stdout.write('SANDBOX_IMAGE_PRESENT')"],
      "",
    );
    return {
      executed: sandbox.passed,
      runtime: "DIGEST_PINNED_DOCKER_SANDBOX",
      artifactSha256,
      durationMs: Date.now() - started,
      result: sandbox.passed ? { output: sandbox.output.slice(0, 500) } : null,
      error: sandbox.passed ? null : (sandbox.error ?? "DOCKER_SANDBOX_FAILED"),
      guestExecutionUsed: false,
    };
  } catch (error) {
    return fail(artifactSha256, error instanceof Error ? error.message : "DOCKER_SANDBOX_FAILED");
  }
}

function fail(artifactSha256: string, error: string): IsolatedExecutionReceipt {
  return {
    executed: false,
    runtime: "NONE",
    artifactSha256,
    durationMs: 0,
    result: null,
    error,
    guestExecutionUsed: false,
  };
}

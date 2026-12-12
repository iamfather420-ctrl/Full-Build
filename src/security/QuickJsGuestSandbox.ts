import { getQuickJS } from "quickjs-emscripten";

export interface QuickJsGuestLimits {
  timeoutMs?: number;
  memoryBytes?: number;
  stackBytes?: number;
  maxResultBytes?: number;
}

export interface QuickJsGuestResult {
  passed: boolean;
  result?: unknown;
  runtime: "QUICKJS_WASM_NO_HOST_CAPABILITIES";
  durationMs: number;
  memoryLimitBytes: number;
  error?: string;
}

const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_RESULT_BYTES = 32 * 1024;

/**
 * Runs a pure synchronous JavaScript function body in a fresh QuickJS WASM
 * context. The source is NOT an ES module: imports/exports and host bindings
 * are not part of the guest artifact contract.
 *
 * No Node/browser globals or host callbacks are installed. This prototype is
 * not a general OS/container boundary and is not yet wired into dispatch.
 */
export async function executeQuickJsGuestArtifact(
  artifactSource: string,
  testInput: Record<string, unknown>,
  limits: QuickJsGuestLimits = {},
): Promise<QuickJsGuestResult> {
  if (typeof artifactSource !== "string" || Buffer.byteLength(artifactSource, "utf8") < 1 ||
      Buffer.byteLength(artifactSource, "utf8") > MAX_SOURCE_BYTES) {
    throw new Error("Guest artifact source must be 1 byte to 1 MiB of UTF-8 JavaScript.");
  }
  if (!testInput || typeof testInput !== "object" || Array.isArray(testInput)) {
    throw new Error("Guest test input must be a JSON object.");
  }
  const inputJson = JSON.stringify(testInput);
  if (Buffer.byteLength(inputJson, "utf8") > MAX_INPUT_BYTES) {
    throw new Error("Guest test input exceeds 64 KiB.");
  }

  const timeoutMs = Math.min(Math.max(Math.floor(limits.timeoutMs ?? 1500), 50), 3000);
  const memoryBytes = Math.min(Math.max(Math.floor(limits.memoryBytes ?? 32 * 1024 * 1024), 4 * 1024 * 1024), 64 * 1024 * 1024);
  const stackBytes = Math.min(Math.max(Math.floor(limits.stackBytes ?? 256 * 1024), 32 * 1024), 1024 * 1024);
  const maxResultBytes = Math.min(Math.max(Math.floor(limits.maxResultBytes ?? MAX_RESULT_BYTES), 1024), MAX_RESULT_BYTES);
  const started = Date.now();
  const deadline = started + timeoutMs;

  const quickJs = await getQuickJS();
  const wrapper = [
    "(() => {",
    `const input = JSON.parse(${JSON.stringify(inputJson)});`,
    "const guest = function(input) {",
    artifactSource,
    "};",
    "const output = guest(Object.freeze(input));",
    'if (output && (typeof output === "object" || typeof output === "function") && typeof output.then === "function") throw new TypeError("Async artifacts are not supported by this preview runtime.");',
    "return JSON.stringify(output === undefined ? null : output);",
    "})()",
  ].join("\n");

  try {
    const serialized = quickJs.evalCode(wrapper, {
      memoryLimitBytes: memoryBytes,
      maxStackSizeBytes: stackBytes,
      shouldInterrupt: () => Date.now() >= deadline,
    });
    if (typeof serialized !== "string") {
      throw new Error("Guest artifact did not return a JSON-serializable result.");
    }
    if (Buffer.byteLength(serialized, "utf8") > maxResultBytes) {
      throw new Error("Guest result exceeds the configured output limit.");
    }
    return {
      passed: true,
      result: JSON.parse(serialized),
      runtime: "QUICKJS_WASM_NO_HOST_CAPABILITIES",
      durationMs: Date.now() - started,
      memoryLimitBytes: memoryBytes,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : error && typeof error === "object" && "message" in error ? String((error as { message?: unknown }).message ?? "Guest execution failed.") : String(error);
    return {
      passed: false,
      runtime: "QUICKJS_WASM_NO_HOST_CAPABILITIES",
      durationMs: Date.now() - started,
      memoryLimitBytes: memoryBytes,
      error: message.slice(0, 1000),
    };
  }
}

import { Worker } from "node:worker_threads";

export interface QuickJsGuestLimits {
  timeoutMs?: number;
  memoryBytes?: number;
  stackBytes?: number;
  maxResultBytes?: number;
}

export interface QuickJsGuestResult {
  passed: boolean;
  result?: unknown;
  runtime: "QUICKJS_WASM_NO_HOST_CAPABILITIES_WORKER_THREAD";
  durationMs: number;
  memoryLimitBytes: number;
  error?: string;
}

const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_RESULT_BYTES = 32 * 1024;
const MAX_CONCURRENT_GUEST_WORKERS = 2;
let activeGuestWorkers = 0;

const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const send = (message) => { parentPort.postMessage(message); parentPort.close(); };
(async () => {
  const { getQuickJS } = await import("quickjs-emscripten");
  const quickJs = await getQuickJS();
  const wrapper = [
    "(() => {",
    "const input = JSON.parse(" + JSON.stringify(JSON.stringify(workerData.testInput)) + ");",
    "const guest = function(input) {",
    workerData.artifactSource,
    "};",
    "const output = guest(Object.freeze(input));",
    'if (output && (typeof output === "object" || typeof output === "function") && typeof output.then === "function") throw new TypeError("Async artifacts are not supported by this preview runtime.");',
    "return JSON.stringify(output === undefined ? null : output);",
    "})()",
  ].join("\\n");
  const deadline = Date.now() + workerData.timeoutMs;
  try {
    const serialized = quickJs.evalCode(wrapper, {
      memoryLimitBytes: workerData.memoryBytes,
      maxStackSizeBytes: workerData.stackBytes,
      shouldInterrupt: () => Date.now() >= deadline,
    });
    if (typeof serialized !== "string") throw new Error("Guest artifact did not return a JSON-serializable result.");
    send({ ok: true, serialized });
  } catch (error) {
    const message = error instanceof Error ? error.message :
      error && typeof error === "object" && "message" in error ?
        String(error.message ?? "Guest execution failed.") : String(error);
    send({ ok: false, error: message.slice(0, 1000) });
  }
})().catch(error => {
  send({ ok: false, error: String(error && error.message || error).slice(0, 1000) });
});
`;

function resultFailure(started: number, memoryBytes: number, error: string): QuickJsGuestResult {
  return {
    passed: false,
    runtime: "QUICKJS_WASM_NO_HOST_CAPABILITIES_WORKER_THREAD",
    durationMs: Date.now() - started,
    memoryLimitBytes: memoryBytes,
    error: error.slice(0, 1000),
  };
}

/**
 * Runs a pure synchronous JavaScript function body in a disposable Node worker
 * thread containing a fresh QuickJS WASM context. The parent enforces a hard
 * wall-clock timeout by terminating the worker. The worker has no guest-facing
 * Node/browser bindings or callbacks. This is still not an OS/container boundary.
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
  if (activeGuestWorkers >= MAX_CONCURRENT_GUEST_WORKERS) {
    return resultFailure(Date.now(), 0, "Guest preview capacity is busy; retry shortly.");
  }

  const timeoutMs = Math.min(Math.max(Math.floor(limits.timeoutMs ?? 1500), 50), 3000);
  const memoryBytes = Math.min(Math.max(Math.floor(limits.memoryBytes ?? 32 * 1024 * 1024), 4 * 1024 * 1024), 64 * 1024 * 1024);
  const stackBytes = Math.min(Math.max(Math.floor(limits.stackBytes ?? 256 * 1024), 32 * 1024), 1024 * 1024);
  const maxResultBytes = Math.min(Math.max(Math.floor(limits.maxResultBytes ?? MAX_RESULT_BYTES), 1024), MAX_RESULT_BYTES);
  const started = Date.now();
  activeGuestWorkers += 1;

  return await new Promise<QuickJsGuestResult>((resolve) => {
    let settled = false;
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { artifactSource, testInput: JSON.parse(inputJson), timeoutMs, memoryBytes, stackBytes },
      resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 32, stackSizeMb: 2 },
    });
    const finish = (value: QuickJsGuestResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      activeGuestWorkers = Math.max(0, activeGuestWorkers - 1);
      resolve(value);
    };
    const timer = setTimeout(() => {
      void worker.terminate();
      finish(resultFailure(started, memoryBytes, "Guest execution exceeded the parent-enforced wall-clock deadline."));
    }, timeoutMs + 250);
    worker.once("message", (message: { ok?: boolean; serialized?: string; error?: string }) => {
      if (!message || message.ok !== true || typeof message.serialized !== "string") {
        finish(resultFailure(started, memoryBytes, String(message?.error ?? "Guest worker returned an invalid response.")));
        return;
      }
      if (Buffer.byteLength(message.serialized, "utf8") > maxResultBytes) {
        finish(resultFailure(started, memoryBytes, "Guest result exceeds the configured output limit."));
        return;
      }
      try {
        finish({
          passed: true,
          result: JSON.parse(message.serialized),
          runtime: "QUICKJS_WASM_NO_HOST_CAPABILITIES_WORKER_THREAD",
          durationMs: Date.now() - started,
          memoryLimitBytes: memoryBytes,
        });
      } catch {
        finish(resultFailure(started, memoryBytes, "Guest artifact returned invalid JSON output."));
      }
    });
    worker.once("error", (error) => {
      finish(resultFailure(started, memoryBytes, error.message));
    });
    worker.once("exit", (code) => {
      if (!settled) finish(resultFailure(started, memoryBytes, `Guest worker exited unexpectedly (code ${code}).`));
    });
  });
}

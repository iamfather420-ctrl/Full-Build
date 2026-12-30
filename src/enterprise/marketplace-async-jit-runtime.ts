import { Worker } from "node:worker_threads";

export interface MarketplaceAsyncJitResult {
  passed: boolean;
  result?: unknown;
  runtime: "NODE_VM_NO_HOST_CAPABILITIES_WORKER_THREAD";
  durationMs: number;
  error?: string;
}

const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const vm = require("node:vm");
const send = (message) => { parentPort.postMessage(message); parentPort.close(); };
(async () => {
  const context = {
    input: Object.freeze(JSON.parse(JSON.stringify(workerData.testInput))),
    JSON, Math, Number, String, Boolean, Array, Object, Date, Map, Set, Promise,
    console: { log() {}, error() {}, warn() {} },
  };
  vm.createContext(context, { name: "solvex-marketplace-jit", codeGeneration: { strings: false, wasm: false } });
  const fnSource = String(workerData.source).replace(/^export default\\s+/, "");
  const script = new vm.Script(
    "(async () => { const exported = " + fnSource + "; return await exported(input); })()",
    { timeout: workerData.timeoutMs }
  );
  try {
    const value = await script.runInContext(context, { timeout: workerData.timeoutMs });
    send({ ok: true, serialized: JSON.stringify(value === undefined ? null : value) });
  } catch (error) {
    send({ ok: false, error: String(error && error.message || error).slice(0, 1000) });
  }
})().catch(error => send({ ok: false, error: String(error && error.message || error).slice(0, 1000) }));
`;

export async function executeMarketplaceAsyncJit(
  source: string,
  testInput: Record<string, unknown>,
  timeoutMs = 1500,
): Promise<MarketplaceAsyncJitResult> {
  const started = Date.now();
  return await new Promise((resolve) => {
    let settled = false;
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { source, testInput, timeoutMs },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 2 },
    });
    const finish = (value: MarketplaceAsyncJitResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => {
      finish({
        passed: false,
        runtime: "NODE_VM_NO_HOST_CAPABILITIES_WORKER_THREAD",
        durationMs: Date.now() - started,
        error: "Isolated execution exceeded the parent-enforced wall-clock deadline.",
      });
    }, timeoutMs + 250);
    worker.once("message", (message: { ok?: boolean; serialized?: string; error?: string }) => {
      if (!message || message.ok !== true || typeof message.serialized !== "string") {
        finish({
          passed: false,
          runtime: "NODE_VM_NO_HOST_CAPABILITIES_WORKER_THREAD",
          durationMs: Date.now() - started,
          error: String(message?.error ?? "Isolated worker returned an invalid response."),
        });
        return;
      }
      try {
        finish({
          passed: true,
          result: JSON.parse(message.serialized),
          runtime: "NODE_VM_NO_HOST_CAPABILITIES_WORKER_THREAD",
          durationMs: Date.now() - started,
        });
      } catch {
        finish({
          passed: false,
          runtime: "NODE_VM_NO_HOST_CAPABILITIES_WORKER_THREAD",
          durationMs: Date.now() - started,
          error: "Isolated artifact returned invalid JSON output.",
        });
      }
    });
    worker.once("error", (error) => {
      finish({
        passed: false,
        runtime: "NODE_VM_NO_HOST_CAPABILITIES_WORKER_THREAD",
        durationMs: Date.now() - started,
        error: error.message,
      });
    });
    worker.once("exit", (code) => {
      if (!settled) {
        finish({
          passed: false,
          runtime: "NODE_VM_NO_HOST_CAPABILITIES_WORKER_THREAD",
          durationMs: Date.now() - started,
          error: `Isolated worker exited unexpectedly (code ${code}).`,
        });
      }
    });
  });
}

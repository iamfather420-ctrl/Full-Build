import { pathToFileURL } from "node:url";
import { NeonMmtiTrackQueue, type MmtiQueueJob } from "../src/enterprise/NeonMmtiTrackQueue.js";
import { createS3EnterpriseArtifactStore } from "../src/enterprise/artifact-store.js";
import { executeQuickJsGuestArtifact } from "../src/security/QuickJsGuestSandbox.js";

const TRACK = "CUSTOMER_EXECUTION" as const;
const POLICY_SHA256 = "86f56bd7bec525327bf272f9169b3f320ec910d6aa53b7a00bff95bc547ab6ad";
const workerId = process.env.SOLVEX_MMTI_QUICKJS_WORKER_ID?.trim() ?? "";

type QuickJsJobPayload = {
  sessionId: string; runId: string; productId: string;
  sourceTenantId: string; artifactObjectKey: string; artifactSha256: string;
  artifactFormat: string; runtimePolicySha256: string;
  testInput: Record<string, unknown>;
};
type QuickJsReceipt = Record<string, unknown>;
type Dependencies = {
  getArtifact: (input: { tenantId: string; objectKey: string; expectedSha256: string }) => Promise<Buffer>;
  execute: typeof executeQuickJsGuestArtifact;
};

function payloadOf(job: MmtiQueueJob): QuickJsJobPayload {
  const p = job.payload;
  const uuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
  if (p.runtime !== "QUICKJS_WASM" || !uuid(p.sessionId) || !uuid(p.runId) || !uuid(p.productId) ||
      typeof p.sourceTenantId !== "string" || !/^tenant:[A-Za-z0-9:_-]{1,120}$/.test(p.sourceTenantId) ||
      typeof p.artifactObjectKey !== "string" || p.artifactObjectKey.length > 1024 ||
      typeof p.artifactSha256 !== "string" || !/^[a-f0-9]{64}$/.test(p.artifactSha256) ||
      p.artifactFormat !== "quickjs-function-body-v1" ||
      p.runtimePolicySha256 !== POLICY_SHA256 ||
      !p.testInput || typeof p.testInput !== "object" || Array.isArray(p.testInput) ||
      Buffer.byteLength(JSON.stringify(p.testInput), "utf8") > 48 * 1024) {
    throw new Error("MMTI_QUICKJS_CUSTOMER_PAYLOAD_INVALID");
  }
  return p as unknown as QuickJsJobPayload;
}

export async function processQuickJsCustomerExecutionJob(
  queue: NeonMmtiTrackQueue,
  job: MmtiQueueJob,
  id = workerId,
  dependencies: Dependencies = {
    getArtifact: (input) => createS3EnterpriseArtifactStore("SOLVEX_MMTI_QUICKJS_ARTIFACT").get(input),
    execute: executeQuickJsGuestArtifact,
  },
): Promise<void> {
  if (job.track !== TRACK || job.tenantId === "daisy-system") throw new Error("MMTI_CUSTOMER_TRACK_BOUNDARY_REJECTED");
  try {
    const payload = payloadOf(job);
    const bytes = await dependencies.getArtifact({
      tenantId: payload.sourceTenantId,
      objectKey: payload.artifactObjectKey,
      expectedSha256: payload.artifactSha256,
    });
    if (!bytes.length || bytes.length > 1024 * 1024) throw new Error("MMTI_QUICKJS_ARTIFACT_SIZE_REJECTED");
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const execution = await dependencies.execute(source, payload.testInput, {
      timeoutMs: 1500, memoryBytes: 32 * 1024 * 1024,
      stackBytes: 256 * 1024, maxResultBytes: 32 * 1024,
    });
    const receipt: QuickJsReceipt = {
      tenantId: job.tenantId, sessionId: payload.sessionId, runId: payload.runId,
      productId: payload.productId, artifactSha256: payload.artifactSha256,
      sandboxPolicySha256: payload.runtimePolicySha256,
      runner: execution.runtime, passed: execution.passed, exitCode: execution.passed ? 0 : 1,
      timedOut: Boolean(execution.error?.includes("deadline") || execution.error?.includes("interrupted")),
      oomKilled: false, output: execution.passed ? JSON.stringify(execution.result ?? null) : "",
      error: execution.error ?? null, independentVerification: "NOT_PERFORMED",
      releaseAuthorized: false, marketplaceAuthorized: false, paymentsEnabled: false,
    };
    const completed = await queue.complete(
      { tenantId: job.tenantId, track: TRACK, jobId: job.id, workerId: id },
      { httpStatus: execution.passed ? 200 : 422, receipt },
    );
    if (!completed) throw new Error("MMTI_QUICKJS_CUSTOMER_QUEUE_LEASE_LOST");
  } catch (error) {
    const code = (error instanceof Error ? error.message : "MMTI_QUICKJS_CUSTOMER_EXECUTION_FAILED")
      .replace(/[^A-Z0-9_:-]/gi, "_").toUpperCase().slice(0, 120) || "MMTI_QUICKJS_CUSTOMER_EXECUTION_FAILED";
    await queue.fail({
      tenantId: job.tenantId, track: TRACK, jobId: job.id, workerId: id,
      errorCode: code, retryAfterSeconds: 10,
    });
  }
}

async function main() {
  if (!workerId || workerId.length > 160) throw new Error("MMTI_QUICKJS_WORKER_CONFIGURATION_BLOCKED");
  const probe = await executeQuickJsGuestArtifact("return 40 + 2;", {}, { timeoutMs: 500, memoryBytes: 4 * 1024 * 1024, stackBytes: 32 * 1024 });
  if (!probe.passed || probe.result !== 42) throw new Error("MMTI_QUICKJS_RUNTIME_SELF_TEST_FAILED");
  const queue = await NeonMmtiTrackQueue.fromEnvironment("worker");
  let stopping = false;
  process.once("SIGTERM", () => { stopping = true; });
  process.once("SIGINT", () => { stopping = true; });
  while (!stopping) {
    const job = await queue.claimNextCustomer({ workerId, leaseSeconds: 90, runtime: "QUICKJS_WASM" });
    if (job) await processQuickJsCustomerExecutionJob(queue, job, workerId);
    else await new Promise(resolve => setTimeout(resolve, 750));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  void main().catch(error => {
    process.stderr.write((error instanceof Error ? error.message : "MMTI_QUICKJS_WORKER_FAILED") + "\n");
    process.exitCode = 1;
  });
}

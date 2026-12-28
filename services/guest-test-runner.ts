import { createHash, createPublicKey, randomUUID, verify as verifySignature } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { neon } from "@neondatabase/serverless";
import { signGuestReceipt } from "../src/enterprise/guest-receipt-signature.js";
import { createS3EnterpriseArtifactStore } from "../src/enterprise/artifact-store.js";
import { redactGuestReceiptForStorage, verifyGuestInputFingerprintKey } from "../src/enterprise/guest-input-evidence.js";
import { IsolatedExecutionSandbox } from "../src/security/IsolatedExecutionSandbox.js";
import { validateGuestDockerMtls } from "./guest-runner-docker-config.js";
import { buildGuestExecutionReceipt } from "./guest-runner-receipt.js";
import {
  appendLifecycle,
  claimDecision,
  createInFlightGate,
  createWorkerHeartbeat,
  executionVerifiedBody,
  guestRunnerWorkerId,
  inspectDockerCertificates,
  livenessBody,
  missingGuestRunnerConfig,
  type GuestLifecycleState,
  type LifecycleEvent,
} from "./guest-runner-operations.js";

type Claims = {
  v: 1; iss: string; aud: string; scope: "guest:test:execute";
  tenant_id: string; session_id: string; run_id: string; product_id: string; source_tenant_id: string;
  artifact_sha256: string; artifact_object_key: string;
  input_fingerprint_key_sha256: string;
  sandbox_image: string; sandbox_policy_sha256: string;
  nonce: string; iat: number; exp: number; kid: string;
};
type ActiveJob = {
  claims: Claims;
  lifecycle: LifecycleEvent[];
  settled: boolean;
  outcome: "open" | "succeeded" | "failed" | "blocked";
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const NONCE = /^[A-Za-z0-9_-]{32,128}$/;
const port = Number(process.env.PORT ?? 10002);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT is invalid.");

const configuredWorkerId = guestRunnerWorkerId();
const workerId = configuredWorkerId === "guest-runner-unconfigured" ? `guest-runner-${randomUUID()}` : configuredWorkerId;
const heartbeat = createWorkerHeartbeat(workerId);
const gate = createInFlightGate();
const activeJobs = new Set<ActiveJob>();
let lastCertificateAlert: string | null = null;
let sqlClient: ReturnType<typeof neon> | null = null;

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`Guest runner configuration missing: ${name}`);
  return value;
}
function database() {
  const databaseUrl = required("SOLVEX_GUEST_RUNNER_DATABASE_URL");
  if (!sqlClient) sqlClient = neon(databaseUrl);
  return sqlClient;
}
function json(res: ServerResponse, status: number, value: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  res.end(JSON.stringify(value));
}
function failureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "GUEST_EXECUTION_BLOCKED";
  if (message.length > 180 || /private key|BEGIN [A-Z ]*KEY/i.test(message)) return "GUEST_EXECUTION_BLOCKED";
  return message;
}
function signIfPossible(receipt: Record<string, unknown>): Record<string, unknown> {
  const key = process.env.SOLVEX_GUEST_RUNNER_RECEIPT_PRIVATE_KEY ?? "";
  const keyId = process.env.SOLVEX_GUEST_RUNNER_RECEIPT_KEY_ID?.trim() ?? "";
  if (!key.includes("BEGIN PRIVATE KEY") || !/^[A-Za-z0-9._:-]{1,128}$/.test(keyId)) return receipt;
  return signGuestReceipt(receipt, key, keyId);
}
async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) {
    const part = Buffer.from(chunk); size += part.length;
    if (size > 32 * 1024) throw new Error("Request exceeds 32 KiB.");
    chunks.push(part);
  }
  if (!size) throw new Error("Request body is required.");
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Request body must be an object.");
  return value;
}
function parseClaims(token: string): Claims {
  if (token.length > 16_384) throw new Error("Dispatch exceeds token limit.");
  const parts = token.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) throw new Error("Dispatch encoding is invalid.");
  const payload = Buffer.from(parts[0], "base64url");
  const signature = Buffer.from(parts[1], "base64url");
  if (signature.length !== 64) throw new Error("Dispatch signature length is invalid.");
  const value = JSON.parse(payload.toString("utf8")) as Record<string, unknown>;
  const keys = [
    "artifact_object_key","artifact_sha256","aud","exp","iat","input_fingerprint_key_sha256","iss","kid","nonce","product_id",
    "run_id","sandbox_image","sandbox_policy_sha256","scope","session_id","source_tenant_id","tenant_id","v",
  ].sort();
  const actual = Object.keys(value).sort();
  if (actual.length !== keys.length || actual.some((key, index) => key !== keys[index])) throw new Error("Dispatch has missing or unknown claims.");
  if (value.v !== 1 || value.scope !== "guest:test:execute") throw new Error("Dispatch scope is not authorized.");
  for (const key of ["iss","aud","kid","tenant_id","session_id","run_id","product_id","source_tenant_id","artifact_object_key","artifact_sha256","input_fingerprint_key_sha256","sandbox_image","sandbox_policy_sha256","nonce"]) {
    if (typeof value[key] !== "string" || !(value[key] as string).trim()) throw new Error(`Dispatch claim ${key} is missing.`);
  }
  if (!String(value.tenant_id).startsWith("guest:") || String(value.tenant_id).length > 128) throw new Error("Guest tenant claim is invalid.");
  if (!/^tenant:[A-Za-z0-9:_-]{1,120}$/.test(String(value.source_tenant_id))) throw new Error("Source artifact tenant claim is invalid.");
  if (!UUID.test(String(value.session_id)) || !UUID.test(String(value.run_id))) throw new Error("Guest session or run ID is invalid.");
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(String(value.product_id))) throw new Error("Product identifier is invalid.");
  if (!SHA256.test(String(value.artifact_sha256)) || !SHA256.test(String(value.sandbox_policy_sha256)) || !SHA256.test(String(value.input_fingerprint_key_sha256))) throw new Error("Artifact, policy, or fingerprint-key digest is invalid.");
  if (!NONCE.test(String(value.nonce))) throw new Error("Dispatch nonce is invalid.");
  if (String(value.artifact_object_key).length > 1024 || String(value.artifact_object_key).includes("..") || String(value.artifact_object_key).startsWith("/")) throw new Error("Artifact object key is invalid.");
  if (!/^\S+@sha256:[a-f0-9]{64}$/i.test(String(value.sandbox_image))) throw new Error("Sandbox image must be digest-pinned.");
  if (!Number.isSafeInteger(value.iat) || !Number.isSafeInteger(value.exp)) throw new Error("Dispatch timestamps are invalid.");
  const payloadText = JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)));
  if (payloadText !== payload.toString("utf8")) throw new Error("Dispatch claims are not canonically serialized.");
  return value as unknown as Claims;
}
function verifyDispatch(token: string): Claims {
  const claims = parseClaims(token);
  const issuer = process.env.SOLVEX_GUEST_RUNNER_ISSUER?.trim() || required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER");
  const audience = process.env.SOLVEX_GUEST_RUNNER_AUDIENCE?.trim() || required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE");
  const policy = (process.env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256?.trim() || required("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256")).toLowerCase();
  const configuredImage = required("SOLVEX_GUEST_SANDBOX_IMAGE");
  const allowedImages = (process.env.SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES?.trim() || configuredImage).split(",").map(x => x.trim()).filter(Boolean);
  const keys = JSON.parse(process.env.SOLVEX_GUEST_RUNNER_PUBLIC_KEYS?.trim() || required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS")) as Record<string,string>;
  if (claims.iss !== issuer || claims.aud !== audience || claims.sandbox_policy_sha256 !== policy) throw new Error("Dispatch issuer, audience, or policy mismatch.");
  if (claims.sandbox_image !== configuredImage || !allowedImages.includes(claims.sandbox_image)) throw new Error("Sandbox image is not the configured allowlisted image.");
  const publicKey = Object.prototype.hasOwnProperty.call(keys, claims.kid) ? keys[claims.kid] : undefined;
  if (!publicKey || !publicKey.includes("BEGIN PUBLIC KEY")) throw new Error("Dispatch signing key is not trusted.");
  const [payloadPart, signaturePart] = token.split(".");
  if (!verifySignature(null, Buffer.from(payloadPart, "base64url"), createPublicKey(publicKey), Buffer.from(signaturePart, "base64url"))) throw new Error("Dispatch signature verification failed.");
  const now = Math.floor(Date.now() / 1000);
  if (claims.exp <= now || claims.iat > now + 15 || claims.exp <= claims.iat || claims.exp - claims.iat > 120) throw new Error("Dispatch is expired or exceeds the 120-second lifetime.");
  return claims;
}
function dockerInvocationEnv(): { PATH: string; DOCKER_HOST: string; DOCKER_TLS_VERIFY: "1"; DOCKER_CERT_PATH: string } | null {
  const dockerMtls = validateGuestDockerMtls();
  if (!dockerMtls.ok) return null;
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    DOCKER_HOST: dockerMtls.host,
    DOCKER_TLS_VERIFY: "1",
    DOCKER_CERT_PATH: dockerMtls.certPath,
  };
}
function spawnDockerText(args: string[], timeoutMs = 4000): Promise<string | null> {
  const env = dockerInvocationEnv();
  if (!env) return Promise.resolve(null);
  return new Promise(resolve => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "ignore"], env });
    let output = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(null); }, timeoutMs);
    child.stdout.on("data", chunk => { output += chunk.toString("utf8"); });
    child.on("error", () => { clearTimeout(timer); resolve(null); });
    child.on("close", code => { clearTimeout(timer); resolve(code === 0 ? output.trim() : null); });
  });
}
async function claimRun(claims: Claims, nonceHash: string, receiptJson: string): Promise<boolean> {
  const rows = await database()`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.guest_test_runs r
       SET status = 'running', started_at = NOW(), dispatch_nonce_sha256 = ${nonceHash},
           receipt = ${receiptJson}::jsonb
      FROM tenant_context
     WHERE r.tenant_id = tenant_context.tenant_id
       AND r.id = ${claims.run_id}::uuid
       AND r.session_id = ${claims.session_id}::uuid
       AND r.product_id = ${claims.product_id}
       AND r.artifact_sha256 = ${claims.artifact_sha256}
       AND r.status = 'queued'
       AND r.dispatch_nonce_sha256 IS NULL
       AND EXISTS (
         SELECT 1 FROM solvex_enterprise.guest_test_sessions s
          WHERE s.tenant_id = r.tenant_id AND s.id = r.session_id
            AND s.product_id = r.product_id
            AND s.artifact_sha256 = r.artifact_sha256
            AND s.status = 'active' AND s.expires_at > NOW()
       )
    RETURNING r.id
  `;
  return claimDecision(rows.length) === "claimed";
}
async function persistLifecycle(claims: Claims, lifecycle: LifecycleEvent[]): Promise<void> {
  const receipt = JSON.stringify({ lifecycleVersion: 1, lifecycle });
  const rows = await database()`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.guest_test_runs r
       SET receipt = ${receipt}::jsonb
      FROM tenant_context
     WHERE r.tenant_id = tenant_context.tenant_id
       AND r.id = ${claims.run_id}::uuid
       AND r.session_id = ${claims.session_id}::uuid
       AND r.status = 'running'
    RETURNING r.id
  `;
  if (rows.length !== 1) throw new Error("LIFECYCLE_PERSIST_FAILED");
}
async function note(job: ActiveJob, state: GuestLifecycleState, detail?: string): Promise<void> {
  job.lifecycle = appendLifecycle(job.lifecycle, state, new Date().toISOString(), detail);
  await persistLifecycle(job.claims, job.lifecycle);
}
async function finishRun(claims: Claims, status: "succeeded" | "failed" | "blocked", receipt: Record<string, unknown>): Promise<void> {
  const persistedReceipt = redactGuestReceiptForStorage(receipt);
  await database()`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.guest_test_runs r
       SET status = ${status}, finished_at = NOW(), receipt = ${JSON.stringify(persistedReceipt)}::jsonb
      FROM tenant_context
     WHERE r.tenant_id = tenant_context.tenant_id
       AND r.id = ${claims.run_id}::uuid
       AND r.session_id = ${claims.session_id}::uuid
       AND r.status = 'running'
  `;
}
async function settle(
  job: ActiveJob,
  status: "succeeded" | "failed" | "blocked",
  receipt: Record<string, unknown>,
): Promise<ActiveJob["outcome"]> {
  if (job.settled) return job.outcome;
  job.settled = true;
  job.outcome = status;
  try {
    await finishRun(job.claims, status, receipt);
    return status;
  } catch (error) {
    job.settled = false;
    job.outcome = "open";
    throw error;
  }
}
function validateTestInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("testInput must be a JSON object.");
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded, "utf8") > 12 * 1024) throw new Error("testInput exceeds 12 KiB.");
  return value as Record<string, unknown>;
}
async function execute(claims: Claims, testInput: Record<string, unknown>, fingerprintKey: string, lifecycle: LifecycleEvent[]) {
  const dockerMtls = validateGuestDockerMtls();
  if (!dockerMtls.ok) throw new Error("Dedicated remote Docker mTLS is not ready: " + dockerMtls.reason);
  const engineIdentity = await spawnDockerText(["info", "--format", "{{.ID}}"]);
  if (!engineIdentity) throw new Error("Dedicated Docker engine identity probe failed.");
  if (engineIdentity !== dockerMtls.engineId) throw new Error("Connected Docker engine does not match the pinned dedicated engine identity.");
  const runnerPolicySha256 = (process.env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256?.trim() || required("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256")).toLowerCase();
  if (claims.sandbox_policy_sha256 !== runnerPolicySha256) throw new Error("Guest sandbox policy digest mismatch.");
  const sourcePrefix = "tenant-" + createHash("sha256").update(claims.source_tenant_id).digest("hex").slice(0, 32) + "/jobs/";
  if (!claims.artifact_object_key.startsWith(sourcePrefix) || claims.artifact_object_key.length > 1024 || claims.artifact_object_key.includes("..") || claims.artifact_object_key.includes("\\") || !/\/jobs\/[0-9a-f-]{36}\/artifacts\//i.test(claims.artifact_object_key)) throw new Error("Artifact object key is outside the signed source tenant namespace.");
  const artifactStore = createS3EnterpriseArtifactStore("SOLVEX_GUEST_RUNNER_ARTIFACT");
  const artifact = await artifactStore.get({
    tenantId: claims.source_tenant_id,
    objectKey: claims.artifact_object_key,
    expectedSha256: claims.artifact_sha256,
  });
  const artifactSource = artifact.toString("utf8");
  if (Buffer.byteLength(artifactSource, "utf8") > 10 * 1024 * 1024 || !Buffer.from(artifactSource, "utf8").equals(artifact)) {
    throw new Error("Guest artifact must be valid UTF-8 source no larger than 10 MiB.");
  }
  const packet = JSON.stringify({ artifactSource, testInput });
  const startedAt = new Date().toISOString();
  const executionStartedAt = performance.now();
  const result = await IsolatedExecutionSandbox.execute(
    claims.sandbox_image,
    ["--guest-test"],
    packet,
    { timeoutMs: 20_000, memoryBytes: 256 * 1024 * 1024, cpuCount: 1, pidsLimit: 32, maxOutputBytes: 64 * 1024 },
  );
  const executionDurationMs = Math.max(0, Math.round(performance.now() - executionStartedAt));
  const finishedAt = new Date().toISOString();
  return buildGuestExecutionReceipt(claims, testInput, result, executionDurationMs, fingerprintKey, {
    runnerId: workerId,
    startedAt,
    finishedAt,
    isolationPolicyVersion: claims.sandbox_policy_sha256,
    lifecycle,
  });
}
async function collectReadiness(): Promise<{ ready: boolean; missing: string[]; executionProbe: "PASS" | "BLOCKED"; certificateAlert: string | null }> {
  const missing = missingGuestRunnerConfig();
  let certificateAlert: string | null = null;
  if (!missing.includes("DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID")) {
    try {
      const certificates = inspectDockerCertificates(process.env.DOCKER_CERT_PATH!.trim());
      certificateAlert = certificates.alert;
      if (certificates.expired) missing.push("CERTIFICATE_EXPIRED");
    } catch {
      missing.push("CERTIFICATE_UNREADABLE");
    }
  }
  lastCertificateAlert = certificateAlert;
  if (missing.length) return { ready: false, missing, executionProbe: "BLOCKED", certificateAlert };
  const dockerInfo = await spawnDockerText(["info", "--format", "{{.ServerVersion}}"]);
  const engineIdentity = dockerInfo ? await spawnDockerText(["info", "--format", "{{.ID}}"]) : null;
  const dockerEngineIdentityMatches = engineIdentity === process.env.SOLVEX_GUEST_DOCKER_ENGINE_ID;
  const imageId = dockerInfo && dockerEngineIdentityMatches
    ? await spawnDockerText(["image", "inspect", "--format", "{{.Id}}", process.env.SOLVEX_GUEST_SANDBOX_IMAGE!])
    : null;
  let sandboxExecutionVerified = false;
  if (dockerInfo && dockerEngineIdentityMatches && imageId) {
    try {
      const probePacket = JSON.stringify({
        artifactSource: 'export default async function(input) { return { echo: input.message, isolated: true }; }',
        testInput: { message: "solvex-runner-readiness-probe" },
      });
      const probe = await IsolatedExecutionSandbox.execute(
        process.env.SOLVEX_GUEST_SANDBOX_IMAGE!,
        ["--guest-test"],
        probePacket,
        { timeoutMs: 8000, memoryBytes: 256 * 1024 * 1024, cpuCount: 1, pidsLimit: 32, maxOutputBytes: 4096 },
      );
      const output = JSON.parse(probe.output) as { state?: string; result?: { echo?: string; isolated?: boolean } };
      sandboxExecutionVerified = probe.passed &&
        output.state === "GUEST_ARTIFACT_EXECUTED" &&
        output.result?.echo === "solvex-runner-readiness-probe" &&
        output.result?.isolated === true;
    } catch {
      sandboxExecutionVerified = false;
    }
  }
  const probeMissing = !dockerInfo ? ["REMOTE_DOCKER_ENGINE_UNAVAILABLE"]
    : !dockerEngineIdentityMatches ? ["DEDICATED_DOCKER_ENGINE_ID_MISMATCH"]
    : !imageId ? ["PINNED_GUEST_SANDBOX_IMAGE_NOT_PRELOADED"]
    : !sandboxExecutionVerified ? ["GUEST_SANDBOX_EXECUTION_SELF_TEST_FAILED"] : [];
  return {
    ready: probeMissing.length === 0,
    missing: probeMissing,
    executionProbe: sandboxExecutionVerified ? "PASS" : "BLOCKED",
    certificateAlert,
  };
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/livez") {
    heartbeat.beat();
    return json(res, 200, livenessBody(heartbeat.snapshot()));
  }
  if (req.method === "GET" && (req.url === "/healthz" || req.url === "/readyz")) {
    const readiness = await collectReadiness();
    heartbeat.setReady(readiness.ready);
    heartbeat.beat();
    return json(res, readiness.ready ? 200 : 503, executionVerifiedBody({ ...readiness, workerId }));
  }
  if (req.method === "GET" && req.url === "/ops") {
    heartbeat.beat();
    return json(res, 200, {
      ...livenessBody(heartbeat.snapshot()),
      activeExecutions: gate.count,
      queueDepth: "NOT_VISIBLE_UNDER_FORCED_RLS",
      certificateAlert: lastCertificateAlert,
      orphanRecovery: "IN_PROCESS_ONLY_FORCED_RLS_BLOCKS_CROSS_TENANT_REAPER",
    });
  }
  if (req.method !== "POST" || req.url !== "/execute") return json(res, 404, { state: "NOT_FOUND" });
  if (!gate.enter()) return json(res, 503, { state: "GUEST_RUNNER_SHUTTING_DOWN" });
  heartbeat.setInFlight(gate.count);
  let job: ActiveJob | null = null;
  try {
    const body = await readBody(req);
    if (Object.keys(body).some(key => ["tenant_id","tenantId","artifact_sha256","artifactSha256","artifact_object_key","input_fingerprint_key_sha256","sandbox_image","worker_id","role"].includes(key))) {
      return json(res, 400, { state: "GUEST_RUNNER_AUTHORITY_FIELDS_REJECTED" });
    }
    if (typeof body.dispatch !== "string") return json(res, 401, { state: "SIGNED_DISPATCH_REQUIRED" });
    const missing = missingGuestRunnerConfig();
    if (missing.length) return json(res, 503, { state: "GUEST_RUNNER_NOT_READY", missing });
    try {
      const certificates = inspectDockerCertificates(process.env.DOCKER_CERT_PATH!.trim());
      if (certificates.expired) return json(res, 503, { state: "GUEST_RUNNER_NOT_READY", missing: ["CERTIFICATE_EXPIRED"] });
    } catch {
      return json(res, 503, { state: "GUEST_RUNNER_NOT_READY", missing: ["CERTIFICATE_UNREADABLE"] });
    }
    const claims = verifyDispatch(body.dispatch);
    const fingerprintKey = verifyGuestInputFingerprintKey(body.receiptHmacKey, claims.input_fingerprint_key_sha256);
    const testInput = validateTestInput(body.testInput);
    const engineIdentity = await spawnDockerText(["info", "--format", "{{.ID}}"]);
    if (engineIdentity !== process.env.SOLVEX_GUEST_DOCKER_ENGINE_ID) {
      return json(res, 503, { state: "GUEST_RUNNER_NOT_EXECUTION_VERIFIED", missing: ["DEDICATED_DOCKER_ENGINE_ID_MISMATCH"] });
    }
    const imageReady = await spawnDockerText(["image", "inspect", "--format", "{{.Id}}", process.env.SOLVEX_GUEST_SANDBOX_IMAGE!]);
    if (!imageReady) return json(res, 503, { state: "GUEST_RUNNER_NOT_EXECUTION_VERIFIED", missing: ["PINNED_GUEST_SANDBOX_IMAGE_NOT_PRELOADED"] });
    const observedAt = new Date().toISOString();
    const initialLifecycle = appendLifecycle(appendLifecycle([], "AUTHENTICATING", observedAt), "PROVISIONING", observedAt);
    const nonceHash = createHash("sha256").update(claims.nonce).digest("hex");
    if (!await claimRun(claims, nonceHash, JSON.stringify({ lifecycleVersion: 1, lifecycle: initialLifecycle }))) {
      return json(res, 409, { state: "GUEST_RUN_NOT_QUEUED_OR_SESSION_INVALID" });
    }
    job = { claims, lifecycle: initialLifecycle, settled: false, outcome: "open" };
    activeJobs.add(job);
    try {
      await note(job, "RUNNING");
      const receipt = await execute(claims, testInput, fingerprintKey, job.lifecycle);
      const terminal: GuestLifecycleState = receipt.timedOut ? "TIMED_OUT" : receipt.passed ? "COMPLETED" : "FAILED";
      await note(job, "VERIFYING");
      job.lifecycle = appendLifecycle(job.lifecycle, terminal, new Date().toISOString());
      const signed = signGuestReceipt(
        { ...receipt, lifecycle: job.lifecycle },
        required("SOLVEX_GUEST_RUNNER_RECEIPT_PRIVATE_KEY"),
        required("SOLVEX_GUEST_RUNNER_RECEIPT_KEY_ID"),
      );
      const outcome = await settle(job, terminal === "COMPLETED" ? "succeeded" : "failed", signed);
      if (outcome !== "succeeded" && outcome !== "failed") {
        return json(res, 503, { state: "GUEST_RUN_SUPERSEDED", passed: false, releaseAuthorized: false, marketplaceAuthorized: false });
      }
      return json(res, signed.passed === true ? 200 : 422, signed);
    } catch (error) {
      const code = failureCode(error);
      if (job.lifecycle.at(-1)?.state !== "FAILED") {
        job.lifecycle = appendLifecycle(job.lifecycle, "FAILED", new Date().toISOString(), code);
      }
      const blocked = signIfPossible({
        state: "GUEST_TEST_BLOCKED",
        passed: false,
        tenantId: claims.tenant_id,
        sessionId: claims.session_id,
        runId: claims.run_id,
        productId: claims.product_id,
        artifactSha256: claims.artifact_sha256,
        sandboxPolicySha256: claims.sandbox_policy_sha256,
        isolationPolicyVersion: claims.sandbox_policy_sha256,
        runnerId: workerId,
        lifecycle: job.lifecycle,
        failureCode: code,
        independentVerification: "NOT_PERFORMED",
        verificationStatus: "AWAITING_VERIFICATION",
        releaseAuthorized: false,
        marketplaceAuthorized: false,
        paymentsEnabled: false,
      });
      let persisted = false;
      try {
        await settle(job, "blocked", blocked);
        persisted = job.settled;
      } catch {
        console.log(JSON.stringify({ event: "guest_runner_settle_failed", workerId, runId: claims.run_id, failureCode: code }));
      }
      return json(res, 503, { ...blocked, persisted });
    }
  } catch (error) {
    return json(res, 401, { state: "GUEST_DISPATCH_REJECTED", reason: failureCode(error) });
  } finally {
    if (job) activeJobs.delete(job);
    gate.leave();
    heartbeat.setInFlight(gate.count);
  }
});

async function shutdown(signal: string): Promise<void> {
  console.log(JSON.stringify({ event: "guest_runner_shutdown", signal, workerId, inFlight: gate.count }));
  server.close();
  const drained = await gate.stopAndWait(20_000);
  for (const job of activeJobs) {
    if (job.settled) continue;
    try {
      job.lifecycle = appendLifecycle(job.lifecycle, "CANCELLED", new Date().toISOString(), "WORKER_SHUTDOWN_BEFORE_RESULT");
      await settle(job, "blocked", signIfPossible({
        state: "GUEST_TEST_CANCELLED",
        passed: false,
        tenantId: job.claims.tenant_id,
        sessionId: job.claims.session_id,
        runId: job.claims.run_id,
        productId: job.claims.product_id,
        artifactSha256: job.claims.artifact_sha256,
        sandboxPolicySha256: job.claims.sandbox_policy_sha256,
        runnerId: workerId,
        lifecycle: job.lifecycle,
        failureCode: "WORKER_SHUTDOWN_BEFORE_RESULT",
        independentVerification: "NOT_PERFORMED",
        verificationStatus: "AWAITING_VERIFICATION",
        releaseAuthorized: false,
        marketplaceAuthorized: false,
        paymentsEnabled: false,
      }));
    } catch {
      console.log(JSON.stringify({ event: "guest_runner_shutdown_persist_failed", workerId, runId: job.claims.run_id }));
    }
  }
  clearInterval(heartbeatTimer);
  console.log(JSON.stringify({ event: "guest_runner_shutdown_complete", workerId, drained, alwaysOn: false }));
  process.exit(0);
}

const heartbeatTimer = setInterval(() => {
  heartbeat.beat();
  console.log(JSON.stringify({ event: "guest_runner_heartbeat", ...heartbeat.snapshot(), alwaysOn: false }));
}, 10_000);
heartbeatTimer.unref();
server.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({
    event: "guest_runner_listening",
    port,
    workerId,
    executionVerified: false,
    alwaysOn: false,
    availability: "LISTENING_IS_NOT_EXECUTION_READINESS",
  }));
});
for (const signal of ["SIGTERM", "SIGINT"] as const) server.once(signal, () => { void shutdown(signal); });

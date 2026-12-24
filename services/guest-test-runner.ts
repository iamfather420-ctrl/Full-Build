import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { validateGuestDockerMtls } from "./guest-runner-docker-config.js";
import { neon } from "@neondatabase/serverless";
import { createS3EnterpriseArtifactStore } from "../src/enterprise/artifact-store.js";
import { redactGuestReceiptForStorage, verifyGuestInputFingerprintKey } from "../src/enterprise/guest-input-evidence.js";
import { IsolatedExecutionSandbox } from "../src/security/IsolatedExecutionSandbox.js";
import { buildGuestExecutionReceipt } from "./guest-runner-receipt.js";

type Claims = {
  v: 1; iss: string; aud: string; scope: "guest:test:execute";
  tenant_id: string; session_id: string; run_id: string; product_id: string; source_tenant_id: string;
  artifact_sha256: string; artifact_object_key: string;
  input_fingerprint_key_sha256: string;
  sandbox_image: string; sandbox_policy_sha256: string;
  nonce: string; iat: number; exp: number; kid: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const NONCE = /^[A-Za-z0-9_-]{32,128}$/;
const port = Number(process.env.PORT ?? 10002);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT is invalid.");

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`Guest runner configuration missing: ${name}`);
  return value;
}
function json(res: ServerResponse, status: number, value: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  res.end(JSON.stringify(value));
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
  const issuer = required("SOLVEX_GUEST_RUNNER_ISSUER");
  const audience = required("SOLVEX_GUEST_RUNNER_AUDIENCE");
  const policy = required("SOLVEX_GUEST_SANDBOX_POLICY_SHA256").toLowerCase();
  const allowedImages = required("SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES").split(",").map(x => x.trim()).filter(Boolean);
  const configuredImage = required("SOLVEX_GUEST_SANDBOX_IMAGE");
  const keys = JSON.parse(required("SOLVEX_GUEST_RUNNER_PUBLIC_KEYS")) as Record<string,string>;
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

const databaseUrl = required("SOLVEX_GUEST_RUNNER_DATABASE_URL");
const sql = neon(databaseUrl);
const artifactStore = createS3EnterpriseArtifactStore("SOLVEX_GUEST_RUNNER_ARTIFACT");
const runnerPolicySha256 = required("SOLVEX_GUEST_SANDBOX_POLICY_SHA256").toLowerCase();

async function claimRun(claims: Claims, nonceHash: string): Promise<boolean> {
  // The session and run are both checked under the signed tenant's forced-RLS context.
  // One atomic transition from queued -> running consumes the run and the nonce.
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.guest_test_runs r
       SET status = 'running', started_at = NOW(), dispatch_nonce_sha256 = ${nonceHash}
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
  return rows.length === 1;
}
async function finishRun(claims: Claims, status: "succeeded" | "failed" | "blocked", receipt: Record<string, unknown>): Promise<void> {
  const persistedReceipt = redactGuestReceiptForStorage(receipt);
  await sql`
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
function validateTestInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("testInput must be a JSON object.");
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded, "utf8") > 12 * 1024) throw new Error("testInput exceeds 12 KiB.");
  return value as Record<string, unknown>;
}
async function execute(claims: Claims, testInput: Record<string, unknown>, fingerprintKey: string) {
  const dockerMtls = validateGuestDockerMtls();
  if (!dockerMtls.ok) throw new Error("Dedicated remote Docker mTLS is not ready: " + dockerMtls.reason);
  const engineIdentity = await new Promise<string>((resolve, reject) => {
    const child = spawn("docker", ["info", "--format", "{{.ID}}"], {
      stdio: ["ignore", "pipe", "ignore"],
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", DOCKER_HOST: dockerMtls.host, DOCKER_TLS_VERIFY: "1", DOCKER_CERT_PATH: dockerMtls.certPath },
    });
    let output = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Dedicated Docker engine identity probe timed out.")); }, 4000);
    child.stdout.on("data", chunk => { output += chunk.toString("utf8"); });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0 && output.trim()) resolve(output.trim());
      else reject(new Error("Dedicated Docker engine identity probe failed."));
    });
  });
  if (engineIdentity !== dockerMtls.engineId) throw new Error("Connected Docker engine does not match the pinned dedicated engine identity.");
  if (claims.sandbox_policy_sha256 !== runnerPolicySha256) throw new Error("Guest sandbox policy digest mismatch.");
  const sourcePrefix = "tenant-" + createHash("sha256").update(claims.source_tenant_id).digest("hex").slice(0, 32) + "/jobs/";
  if (!claims.artifact_object_key.startsWith(sourcePrefix) || claims.artifact_object_key.length > 1024 || claims.artifact_object_key.includes("..") || claims.artifact_object_key.includes("\\") || !/\/jobs\/[0-9a-f-]{36}\/artifacts\//i.test(claims.artifact_object_key)) throw new Error("Artifact object key is outside the signed source tenant namespace.");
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
  const executionStartedAt = performance.now();
  const result = await IsolatedExecutionSandbox.execute(
    claims.sandbox_image,
    ["--guest-test"],
    packet,
    { timeoutMs: 20_000, memoryBytes: 256 * 1024 * 1024, cpuCount: 1, pidsLimit: 32, maxOutputBytes: 64 * 1024 },
  );
  const executionDurationMs = Math.max(0, Math.round(performance.now() - executionStartedAt));
  return buildGuestExecutionReceipt(claims, testInput, result, executionDurationMs, fingerprintKey);
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/healthz") {
    const missing = [
      ...(!process.env.SOLVEX_GUEST_RUNNER_ISSUER ? ["SOLVEX_GUEST_RUNNER_ISSUER"] : []),
      ...(!process.env.SOLVEX_GUEST_RUNNER_AUDIENCE ? ["SOLVEX_GUEST_RUNNER_AUDIENCE"] : []),
      ...(!process.env.SOLVEX_GUEST_RUNNER_PUBLIC_KEYS ? ["SOLVEX_GUEST_RUNNER_PUBLIC_KEYS"] : []),
      ...(!process.env.SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES ? ["SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES"] : []),
      ...(!process.env.SOLVEX_GUEST_SANDBOX_IMAGE ? ["SOLVEX_GUEST_SANDBOX_IMAGE"] : []),
      ...(!process.env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256 ? ["SOLVEX_GUEST_SANDBOX_POLICY_SHA256"] : []),
      ...(!process.env.SOLVEX_GUEST_RUNNER_DATABASE_URL ? ["SOLVEX_GUEST_RUNNER_DATABASE_URL"] : []),
      ...(!process.env.SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ENDPOINT || !process.env.SOLVEX_GUEST_RUNNER_ARTIFACT_S3_BUCKET || !process.env.SOLVEX_GUEST_RUNNER_ARTIFACT_S3_REGION || !process.env.SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ACCESS_KEY_ID || !process.env.SOLVEX_GUEST_RUNNER_ARTIFACT_S3_SECRET_ACCESS_KEY || !process.env.SOLVEX_GUEST_RUNNER_ARTIFACT_STORAGE_PROFILE ? ["READ_ONLY_ARTIFACT_STORAGE_CREDENTIALS"] : []),
      ...(!validateGuestDockerMtls().ok ? ["DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID"] : []),
    ];
    if (missing.length) return json(res, 503, {
      service: "solvex-guest-test-runner", status: "blocked",
      readiness: "NOT_LIVE_VERIFIED", missing, catalogDependency: "NOT_REQUIRED_FOR_RUNNER_BOOT",
      marketplaceRelease: "BLOCKED",
    });
    const dockerEnv = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      DOCKER_HOST: process.env.DOCKER_HOST!,
      DOCKER_TLS_VERIFY: "1",
      DOCKER_CERT_PATH: process.env.DOCKER_CERT_PATH!,
    };
    const dockerInfo = await new Promise<boolean>(resolve => {
      const child = spawn("docker", ["info", "--format", "{{.ServerVersion}}"], { stdio: ["ignore", "pipe", "ignore"], env: dockerEnv });
      let output = "";
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(false); }, 4000);
      child.stdout.on("data", chunk => { output += chunk.toString("utf8"); });
      child.on("error", () => { clearTimeout(timer); resolve(false); });
      child.on("close", code => { clearTimeout(timer); resolve(code === 0 && output.trim().length > 0); });
    });
    const dockerEngineIdentityMatches = dockerInfo && await new Promise<boolean>(resolve => {
      const child = spawn("docker", ["info", "--format", "{{.ID}}"], { stdio: ["ignore", "pipe", "ignore"], env: dockerEnv });
      let output = "";
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(false); }, 4000);
      child.stdout.on("data", chunk => { output += chunk.toString("utf8"); });
      child.on("error", () => { clearTimeout(timer); resolve(false); });
      child.on("close", code => { clearTimeout(timer); resolve(code === 0 && output.trim() === process.env.SOLVEX_GUEST_DOCKER_ENGINE_ID); });
    });
    const imageReady = dockerInfo && await new Promise<boolean>(resolve => {
      const child = spawn("docker", ["image", "inspect", "--format", "{{.Id}}", process.env.SOLVEX_GUEST_SANDBOX_IMAGE!], { stdio: ["ignore", "pipe", "ignore"], env: dockerEnv });
      let output = "";
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(false); }, 4000);
      child.stdout.on("data", chunk => { output += chunk.toString("utf8"); });
      child.on("error", () => { clearTimeout(timer); resolve(false); });
      child.on("close", code => { clearTimeout(timer); resolve(code === 0 && output.trim().length > 0); });
    });
    let sandboxExecutionVerified = false;
    if (dockerInfo && dockerEngineIdentityMatches && imageReady) {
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
    const ready = dockerInfo && dockerEngineIdentityMatches && imageReady && sandboxExecutionVerified;
    const missing = !dockerInfo ? ["REMOTE_DOCKER_ENGINE_UNAVAILABLE"]
      : !dockerEngineIdentityMatches ? ["DEDICATED_DOCKER_ENGINE_ID_MISMATCH"]
      : !imageReady ? ["PINNED_GUEST_SANDBOX_IMAGE_NOT_PRELOADED"]
      : !sandboxExecutionVerified ? ["GUEST_SANDBOX_EXECUTION_SELF_TEST_FAILED"] : [];
    return json(res, ready ? 200 : 503, {
      service: "solvex-guest-test-runner",
      status: ready ? "execution_verified" : "blocked",
      readiness: ready ? "EXECUTION_VERIFIED" : "NOT_EXECUTION_VERIFIED",
      executionProbe: sandboxExecutionVerified ? "PASS" : "BLOCKED",
      missing,
      catalogDependency: "NOT_REQUIRED_FOR_RUNNER_BOOT",
      marketplaceRelease: "BLOCKED",
    });
  }
  if (req.method !== "POST" || req.url !== "/execute") return json(res, 404, { state: "NOT_FOUND" });
  let claims: Claims | null = null;
  try {
    const body = await readBody(req);
    if (Object.keys(body).some(key => ["tenant_id","tenantId","artifact_sha256","artifactSha256","artifact_object_key","input_fingerprint_key_sha256","sandbox_image","worker_id","role"].includes(key))) {
      return json(res, 400, { state: "GUEST_RUNNER_AUTHORITY_FIELDS_REJECTED" });
    }
    if (typeof body.dispatch !== "string") return json(res, 401, { state: "SIGNED_DISPATCH_REQUIRED" });
    claims = verifyDispatch(body.dispatch);
    const fingerprintKey = verifyGuestInputFingerprintKey(body.receiptHmacKey, claims.input_fingerprint_key_sha256);
    const testInput = validateTestInput(body.testInput);
    const nonceHash = createHash("sha256").update(claims.nonce).digest("hex");
    if (!await claimRun(claims, nonceHash)) return json(res, 409, { state: "GUEST_RUN_NOT_QUEUED_OR_SESSION_INVALID" });
    try {
      const receipt = await execute(claims, testInput, fingerprintKey);
      await finishRun(claims, receipt.passed ? "succeeded" : "failed", receipt);
      return json(res, receipt.passed ? 200 : 422, receipt);
    } catch (error) {
      const receipt = {
        state: "GUEST_TEST_BLOCKED", passed: false,
        tenantId: claims.tenant_id, sessionId: claims.session_id, runId: claims.run_id,
        productId: claims.product_id, sandboxPolicySha256: claims.sandbox_policy_sha256,
        artifactSha256: claims.artifact_sha256,
        reason: error instanceof Error ? error.message : "GUEST_EXECUTION_BLOCKED",
        independentVerification: "NOT_PERFORMED", releaseAuthorized: false,
        marketplaceAuthorized: false, paymentsEnabled: false,
      };
      await finishRun(claims, "blocked", receipt);
      return json(res, 503, receipt);
    }
  } catch (error) {
    return json(res, 401, { state: "GUEST_DISPATCH_REJECTED", reason: error instanceof Error ? error.message : "INVALID_DISPATCH" });
  }
});

server.listen(port, "0.0.0.0", () => console.log(`SOLVEX guest test runner listening on ${port}`));
for (const signal of ["SIGTERM", "SIGINT"] as const) server.once(signal, () => server.close(() => process.exit(0)));

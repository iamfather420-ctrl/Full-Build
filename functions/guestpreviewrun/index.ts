import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { createS3EnterpriseArtifactStore } from "../../src/enterprise/artifact-store.js";
import { executeQuickJsGuestInline } from "../../src/security/QuickJsGuestInline.js";

type GuestDispatch = {
  iss: string; aud: string; scope: string; tenant_id: string;
  session_id: string; run_id: string; product_id: string;
  source_tenant_id: string; artifact_sha256: string; artifact_object_key: string;
  artifact_format: string; runtime_policy_sha256: string; nonce: string;
  iat: number; exp: number;
};

const POLICY_SHA256 = "86f56bd7bec525327bf272f9169b3f320ec910d6aa53b7a00bff95bc547ab6ad";
const MAX_BODY_BYTES = 64 * 1024;
const MAX_CONCURRENT_RUNS = 1;
let activeRuns = 0;
let quickJsReady: Promise<boolean> | null = null;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required function configuration: ${name}`);
  return value;
}
async function quickJsHealth(): Promise<boolean> {
  if (!quickJsReady) {
    quickJsReady = executeQuickJsGuestInline("return 40 + 2;", {}, {
      timeoutMs: 500, memoryBytes: 4 * 1024 * 1024, stackBytes: 32 * 1024,
    }).then(result => result.passed && result.result === 42).catch(() => false);
  }
  return quickJsReady;
}
async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) throw new Error("JSON content type required.");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Request body is required.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel(); throw new Error("Request body exceeds 64 KiB."); }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), total);
  const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Request body must be a JSON object.");
  if (Object.keys(parsed).sort().join(",") !== "dispatch,testInput") throw new Error("Only dispatch and testInput are accepted.");
  return parsed as Record<string, unknown>;
}
function verifyDispatch(token: string): GuestDispatch {
  if (token.length < 100 || token.length > 8192) throw new Error("Dispatch token length is invalid.");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) throw new Error("Dispatch token format is invalid.");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as Record<string, unknown>;
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as GuestDispatch;
  if (header.alg !== "EdDSA" || header.typ !== "JWT" || typeof header.kid !== "string") throw new Error("Dispatch signing header is invalid.");
  const keys = JSON.parse(requiredEnv("SOLVEX_GUEST_DISPATCH_PUBLIC_KEYS")) as Record<string, string>;
  const pem = keys[header.kid];
  if (typeof pem !== "string" || !pem.includes("BEGIN PUBLIC KEY")) throw new Error("Dispatch signing key is not trusted.");
  if (!verifySignature(null, Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"), createPublicKey(pem), Buffer.from(parts[2], "base64url"))) {
    throw new Error("Dispatch signature verification failed.");
  }
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== requiredEnv("SOLVEX_GUEST_DISPATCH_ISSUER") ||
      claims.aud !== requiredEnv("SOLVEX_GUEST_DISPATCH_AUDIENCE") ||
      claims.scope !== "guest:test:execute") throw new Error("Dispatch issuer, audience, or scope is invalid.");
  if (!Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) ||
      claims.iat > now + 10 || claims.exp <= now || claims.exp - claims.iat > 120) {
    throw new Error("Dispatch lifetime is invalid or expired.");
  }
  if (!/^guest:[0-9a-f-]{36}$/i.test(claims.tenant_id) ||
      !uuid(claims.session_id) || !uuid(claims.run_id) || !uuid(claims.product_id) ||
      !/^tenant:[A-Za-z0-9:_-]{1,120}$/.test(claims.source_tenant_id) ||
      !/^[a-f0-9]{64}$/.test(claims.artifact_sha256) ||
      !/^[a-f0-9]{64}$/.test(claims.runtime_policy_sha256) ||
      !/^[a-f0-9]{64}$/.test(claims.nonce) ||
      typeof claims.artifact_object_key !== "string" ||
      claims.artifact_object_key.length < 1 || claims.artifact_object_key.length > 1024 ||
      claims.artifact_object_key.startsWith("/") || claims.artifact_object_key.includes("..") ||
      claims.artifact_object_key.includes("\\") ||
      claims.artifact_format !== "quickjs-function-body-v1" ||
      claims.runtime_policy_sha256 !== POLICY_SHA256 ||
      claims.runtime_policy_sha256 !== requiredEnv("SOLVEX_GUEST_RUNTIME_POLICY_SHA256")) {
    throw new Error("Dispatch claims do not satisfy the QuickJS guest runtime policy.");
  }
  return claims;
}

async function executeGuestRun(dispatch: GuestDispatch, testInput: Record<string, unknown>) {
  const sql = neon(requiredEnv("SOLVEX_GUEST_FUNCTION_DATABASE_URL"));
  const catalog = await sql`
    SELECT c.source_tenant_id, c.artifact_sha256, c.artifact_object_key,
           c.artifact_format, c.runtime_policy_sha256, p.is_active
      FROM solvex_enterprise.guest_test_catalog_bindings c
      JOIN storefront.products p ON p.id = c.product_id
     WHERE c.product_id = ${dispatch.product_id}::uuid
       AND c.approval_status = 'approved' AND c.revoked_at IS NULL
     LIMIT 1
  `;
  const binding = catalog[0] as Record<string, unknown> | undefined;
  if (!binding || binding.is_active !== true ||
      binding.source_tenant_id !== dispatch.source_tenant_id ||
      binding.artifact_sha256 !== dispatch.artifact_sha256 ||
      binding.artifact_object_key !== dispatch.artifact_object_key ||
      binding.artifact_format !== dispatch.artifact_format ||
      binding.runtime_policy_sha256 !== dispatch.runtime_policy_sha256) {
    throw new Error("No approved active catalog binding matches this dispatch.");
  }

  const nonceHash = sha256(dispatch.nonce);
  const claimed = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${dispatch.tenant_id}, true)
    ),
    candidate AS MATERIALIZED (
      SELECT s.id AS session_id, r.id AS run_id
        FROM solvex_enterprise.guest_test_sessions s
        JOIN solvex_enterprise.guest_test_runs r
          ON r.tenant_id = s.tenant_id AND r.session_id = s.id
        CROSS JOIN tenant_context
       WHERE s.id = ${dispatch.session_id}::uuid
         AND s.tenant_id = ${dispatch.tenant_id}
         AND s.product_id = ${dispatch.product_id}::uuid
         AND s.artifact_sha256 = ${dispatch.artifact_sha256}
         AND s.status = 'active' AND s.expires_at > NOW()
         AND s.runs_used <= s.max_runs
         AND r.id = ${dispatch.run_id}::uuid
         AND r.product_id = ${dispatch.product_id}::uuid
         AND r.artifact_sha256 = ${dispatch.artifact_sha256}
         AND r.status = 'queued' AND r.dispatch_nonce_sha256 IS NULL
       FOR UPDATE OF s, r
    ),
    claimed AS (
      UPDATE solvex_enterprise.guest_test_runs r
         SET status = 'running', started_at = NOW(),
             dispatch_nonce_sha256 = ${nonceHash}
        FROM candidate c
       WHERE r.id = c.run_id AND r.tenant_id = ${dispatch.tenant_id}
         AND r.status = 'queued' AND r.dispatch_nonce_sha256 IS NULL
       RETURNING r.id
    )
    SELECT id FROM claimed
  `;
  if (claimed.length !== 1) throw new Error("Guest session or run is not active, authorized, or available for another test.");

  let receipt: Record<string, unknown>;
  try {
    const store = createS3EnterpriseArtifactStore("SOLVEX_GUEST_RUNNER_ARTIFACT");
    const bytes = await store.get({
      tenantId: dispatch.source_tenant_id,
      objectKey: dispatch.artifact_object_key,
      expectedSha256: dispatch.artifact_sha256,
    });
    if (bytes.length > 1024 * 1024) throw new Error("QuickJS artifact exceeds 1 MiB.");
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const result = await executeQuickJsGuestInline(source, testInput, {
      timeoutMs: 1500, memoryBytes: 32 * 1024 * 1024,
      stackBytes: 256 * 1024, maxResultBytes: 32 * 1024,
    });
    receipt = {
      contract: "SOLVEX_GUEST_PREVIEW_RECEIPT_V1",
      tenantId: dispatch.tenant_id, sessionId: dispatch.session_id,
      runId: dispatch.run_id, productId: dispatch.product_id,
      artifactSha256: dispatch.artifact_sha256,
      runtimePolicySha256: dispatch.runtime_policy_sha256,
      dispatchNonceSha256: nonceHash,
      status: result.passed ? "SUCCEEDED" : "FAILED",
      passed: result.passed, runtime: result.runtime,
      durationMs: result.durationMs, result: result.result ?? null,
      error: result.error ?? null,
      independentVerification: "NOT_PERFORMED",
      releaseAuthorized: false, purchaseAuthorized: false,
      sourceDownloadAllowed: false, createdAt: new Date().toISOString(),
    };
  } catch (error) {
    receipt = {
      contract: "SOLVEX_GUEST_PREVIEW_RECEIPT_V1",
      tenantId: dispatch.tenant_id, sessionId: dispatch.session_id,
      runId: dispatch.run_id, productId: dispatch.product_id,
      artifactSha256: dispatch.artifact_sha256,
      runtimePolicySha256: dispatch.runtime_policy_sha256,
      dispatchNonceSha256: nonceHash, status: "FAILED", passed: false,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
      independentVerification: "NOT_PERFORMED",
      releaseAuthorized: false, purchaseAuthorized: false,
      sourceDownloadAllowed: false, createdAt: new Date().toISOString(),
    };
  }

  const finalStatus = receipt.passed === true ? "succeeded" : "failed";
  const finished = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${dispatch.tenant_id}, true)
    ),
    updated AS (
      UPDATE solvex_enterprise.guest_test_runs
         SET status = ${finalStatus}, finished_at = NOW(),
             receipt = ${JSON.stringify(receipt)}::jsonb
       WHERE id = ${dispatch.run_id}::uuid
         AND tenant_id = ${dispatch.tenant_id}
         AND status = 'running'
         AND dispatch_nonce_sha256 = ${nonceHash}
         AND EXISTS (SELECT 1 FROM tenant_context)
       RETURNING id
    )
    SELECT id FROM updated
  `;
  if (finished.length !== 1) throw new Error("Guest run receipt could not be durably recorded.");
  return receipt;
}

const handler = {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/runtime-health")) {
      const quickJsOk = await quickJsHealth();
      return json({
        status: quickJsOk ? "ok" : "not_ready",
        service: "solvex-guest-preview-runtime", runtime: "nodejs24",
        quickjsWasm: quickJsOk ? "ready" : "failed",
        executionEnabled: process.env.SOLVEX_GUEST_EXECUTION_ENABLED === "true",
      }, quickJsOk ? 200 : 503);
    }
    if (request.method !== "POST" || url.pathname !== "/execute") return json({ state: "NOT_FOUND" }, 404);
    if (request.headers.get("origin")) return json({ state: "SERVER_TO_SERVER_ONLY" }, 403);
    if (process.env.SOLVEX_GUEST_EXECUTION_ENABLED !== "true") return json({ state: "GUEST_EXECUTION_DISABLED", releaseAuthorized: false }, 503);
    if (activeRuns >= MAX_CONCURRENT_RUNS) return json({ state: "GUEST_RUNTIME_BUSY", retryable: true }, 429);
    activeRuns += 1;
    try {
      const body = await readJsonBody(request);
      if (typeof body.dispatch !== "string" || !body.testInput ||
          typeof body.testInput !== "object" || Array.isArray(body.testInput)) return json({ state: "INVALID_GUEST_RUN_REQUEST" }, 400);
      const dispatch = verifyDispatch(body.dispatch);
      return json(await executeGuestRun(dispatch, body.testInput as Record<string, unknown>));
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
      return json({ state: "GUEST_EXECUTION_REFUSED", reason: message, releaseAuthorized: false }, 403);
    } finally {
      activeRuns = Math.max(0, activeRuns - 1);
    }
  },
};
export default handler;

import { Router, type Request, type Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { createS3EnterpriseArtifactStore } from "../../../../src/enterprise/artifact-store.js";
import { createGuestRunnerDispatchToken } from "../../../../src/enterprise/guest-runner-dispatch.js";
import { redeemCustomerGuestGrant, type CustomerGuestGrantBinding } from "../../../../src/enterprise/customer-guest-grants.js";

type GuestVisitor = { id: string; tenant_id: string; expires_at: string };
type CatalogBinding = {
  product_id: string;
  source_tenant_id: string;
  artifact_sha256: string;
  artifact_object_key: string;
  artifact_format: string;
  runtime_policy_sha256: string;
  max_guest_runs: number;
};

const router = Router();
type SqlClient = ReturnType<typeof neon>;
const QUICKJS_POLICY_SHA256 = "86f56bd7bec525327bf272f9169b3f320ec910d6aa53b7a00bff95bc547ab6ad";
const MAX_GUEST_INPUT_BYTES = 64 * 1024;
const MAX_GUEST_ARTIFACT_BYTES = 1024 * 1024;

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`Guest preview configuration missing: ${name}`);
  return value;
}
function json(res: Response, status: number, body: unknown): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.status(status).json(body);
}
function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
export function isGuestRunnerExecutionVerified(status: number, value: unknown): boolean {
  if (status !== 200 || !value || typeof value !== "object" || Array.isArray(value)) return false;
  const health = value as Record<string, unknown>;
  return health.status === "execution_verified" &&
    health.readiness === "EXECUTION_VERIFIED" &&
    health.executionProbe === "PASS" &&
    Array.isArray(health.missing) && health.missing.length === 0;
}

export function validateGuestTestInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("testInput must be a JSON object.");
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > MAX_GUEST_INPUT_BYTES) {
    throw new TypeError("testInput exceeds 64 KiB or is not JSON serializable.");
  }
  return value as Record<string, unknown>;
}
export function parseGuestVisitorResponse(value: unknown): GuestVisitor {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Neon did not return a guest visitor receipt.");
  const visitor = row as Record<string, unknown>;
  const expiry = typeof visitor.expires_at === "string" ? Date.parse(visitor.expires_at) : NaN;
  if (typeof visitor.id !== "string" || !isUuid(visitor.id) ||
      typeof visitor.tenant_id !== "string" || !/^guest:[0-9a-f-]{36}$/i.test(visitor.tenant_id) ||
      !Number.isFinite(expiry) || expiry <= Date.now()) {
    throw new Error("Neon guest visitor receipt is incomplete or expired.");
  }
  return { id: visitor.id, tenant_id: visitor.tenant_id, expires_at: new Date(expiry).toISOString() };
}
async function guestVisitor(req: Request): Promise<{ token: string; visitor: GuestVisitor }> {
  const token = req.header("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (token.length < 100 || token.length > 8192) throw new Error("GUEST_IDENTITY_REQUIRED");
  const base = required("SOLVEX_GUEST_DATA_API_URL").replace(/\/$/, "");
  const response = await fetch(`${base}/rpc/register_guest_visitor`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json", "content-profile": "solvex_guest_api" },
    body: "{}",
    signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error("GUEST_IDENTITY_REJECTED");
  return { token, visitor: parseGuestVisitorResponse(payload) };
}
async function enterpriseSql(): Promise<SqlClient> {
  const url = required("SOLVEX_ENTERPRISE_DATABASE_URL");
  return neon(url);
}
async function approvedCatalogBinding(sql: SqlClient, productId: string): Promise<CatalogBinding | null> {
  const rows = await sql`
    SELECT c.product_id::text, c.source_tenant_id, c.artifact_sha256,
           c.artifact_object_key, c.artifact_format, c.runtime_policy_sha256,
           c.max_guest_runs
      FROM solvex_enterprise.guest_test_catalog_bindings c
      JOIN storefront.products p ON p.id = c.product_id
     WHERE c.product_id = ${productId}::uuid
       AND c.approval_status = 'approved'
       AND c.revoked_at IS NULL
       AND p.is_active = TRUE
     LIMIT 1
  `;
  const resultRows = rows as unknown as Record<string, unknown>[];
  return resultRows.length === 1 ? resultRows[0] as unknown as CatalogBinding : null;
}
async function persistRunReceipt(sql: SqlClient, tenantId: string, runId: string, receipt: Record<string, unknown>, status: "succeeded" | "failed" | "blocked"): Promise<void> {
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${tenantId}, true)
    ),
    updated AS (
      UPDATE solvex_enterprise.guest_test_runs
         SET status = ${status},
             finished_at = NOW(),
             receipt = ${JSON.stringify(receipt)}::jsonb
       WHERE id = ${runId}::uuid
         AND tenant_id = ${tenantId}
         AND status IN ('queued','running')
         AND EXISTS (SELECT 1 FROM tenant_context)
       RETURNING id
    )
    SELECT id FROM updated
  `;
  const resultRows = rows as unknown as Record<string, unknown>[];
  if (resultRows.length !== 1) throw new Error("GUEST_RUN_RECEIPT_PERSISTENCE_FAILED");
}

async function persistCustomerStage4Receipt(
  sql: SqlClient, visitorTenantId: string, runId: string,
  receipt: Record<string, unknown>, outcome: "succeeded" | "failed" | "blocked",
): Promise<{ receiptId: string; receiptSha256: string }> {
  const serialized = JSON.stringify(receipt);
  const receiptSha256 = sha256(serialized);
  const rows = await sql`
    SELECT * FROM solvex_enterprise.record_customer_guest_stage4_receipt(
      ${visitorTenantId}, ${runId}::uuid, ${receiptSha256}, ${outcome}, ${serialized}::jsonb
    )
  `;
  const resultRows = rows as unknown as Record<string, unknown>[];
  if (resultRows.length !== 1) throw new Error("GUEST_STAGE4_RECEIPT_PERSISTENCE_FAILED");
  return { receiptId: String(resultRows[0].receipt_id), receiptSha256 };
}

async function executionVerifiedRunner(): Promise<URL> {
  const runnerBase = new URL(required("SOLVEX_GUEST_RUNNER_URL"));
  const healthResponse = await fetch(new URL("/healthz", runnerBase), {
    cache: "no-store", signal: AbortSignal.timeout(12_000),
  });
  const health = await healthResponse.json().catch(() => null) as Record<string, unknown> | null;
  if (!isGuestRunnerExecutionVerified(healthResponse.status, health)) throw new Error("GUEST_RUNNER_NOT_EXECUTION_VERIFIED");
  return runnerBase;
}

/** Exchange a customer-issued, one-time capability for a short-lived guest session. */
router.post("/kinetic/guest-preview/customer-sessions", async (req, res) => {
  if (process.env.SOLVEX_GUEST_EXECUTION_ENABLED !== "true") {
    json(res, 503, { state: "GUEST_PREVIEW_DISABLED", executionEnabled: false, releaseAuthorized: false });
    return;
  }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).sort().join(",") !== "redemptionToken" ||
      typeof req.body.redemptionToken !== "string") {
    json(res, 400, { state: "INVALID_CUSTOMER_GUEST_SESSION_REQUEST", releaseAuthorized: false });
    return;
  }
  try {
    const { visitor } = await guestVisitor(req);
    const grant = await redeemCustomerGuestGrant(req.body.redemptionToken);
    const sql = await enterpriseSql();
    const sessionId = randomUUID();
    const expiry = new Date(Math.min(Date.now() + 15 * 60 * 1000, Date.parse(visitor.expires_at), Date.parse(grant.expiresAt)));
    if (!Number.isFinite(expiry.getTime()) || expiry <= new Date()) throw new Error("GUEST_GRANT_EXPIRED");
    const productLabel = `customer-job:${grant.solutionJobId}`;
    const tokenHash = sha256(`${visitor.id}:${sessionId}:${grant.grantId}`);
    const rows = await sql`
      WITH tenant_context AS MATERIALIZED (SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)),
      inserted AS (
        INSERT INTO solvex_enterprise.guest_test_sessions
          (id, tenant_id, product_id, artifact_sha256, token_hash, status, expires_at, max_runs, runs_used,
           grant_id, solution_job_id, artifact_id, metadata)
        SELECT ${sessionId}::uuid, ${visitor.tenant_id}, ${productLabel}, ${grant.artifactSha256},
               ${tokenHash}, 'active', ${expiry.toISOString()}::timestamptz, ${grant.maxRuns}, 0,
               ${grant.grantId}::uuid, ${grant.solutionJobId}::uuid, ${grant.artifactId}::uuid,
               jsonb_build_object('customer_tenant_id', ${grant.customerTenantId}, 'grant_id', ${grant.grantId})
          FROM tenant_context
        RETURNING id, expires_at, max_runs
      ) SELECT id, expires_at, max_runs FROM inserted
    `;
    const sessionRows = rows as unknown as Record<string, unknown>[];
    if (sessionRows.length !== 1) throw new Error("GUEST_SESSION_NOT_CREATED");
    json(res, 201, {
      state: "CUSTOMER_GUEST_TEST_SESSION_CREATED", sessionId: String(sessionRows[0].id),
      solutionJobId: grant.solutionJobId, grantId: grant.grantId,
      artifactSha256: grant.artifactSha256, runtimePolicySha256: grant.runtimePolicySha256,
      expiresAt: new Date(String(sessionRows[0].expires_at)).toISOString(), maxRuns: Number(sessionRows[0].max_runs),
      executionEnabled: true, marketplaceAuthorized: false, independentVerification: "NOT_PERFORMED",
      purchaseAuthorized: false, releaseAuthorized: false, sourceDownloadAllowed: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "GUEST_IDENTITY_REQUIRED" || message === "GUEST_IDENTITY_REJECTED" ? 401 : 403;
    json(res, status, { state: status === 401 ? "GUEST_IDENTITY_REQUIRED" : "CUSTOMER_GUEST_SESSION_BLOCKED", releaseAuthorized: false });
  }
});

router.post("/kinetic/guest-preview/customer-sessions/:sessionId/runs", async (req, res) => {
  if (process.env.SOLVEX_GUEST_EXECUTION_ENABLED !== "true") {
    json(res, 503, { state: "GUEST_PREVIEW_DISABLED", executionEnabled: false, releaseAuthorized: false });
    return;
  }
  const sessionId = req.params.sessionId;
  if (!isUuid(sessionId) || !req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).sort().join(",") !== "testInput") {
    json(res, 400, { state: "INVALID_CUSTOMER_GUEST_RUN_REQUEST", releaseAuthorized: false });
    return;
  }
  let guestInput: Record<string, unknown>;
  try { guestInput = validateGuestTestInput(req.body.testInput); }
  catch { json(res, 413, { state: "GUEST_TEST_INPUT_REJECTED", releaseAuthorized: false }); return; }

  let visitor: GuestVisitor;
  let sql: SqlClient;
  try {
    visitor = (await guestVisitor(req)).visitor;
    sql = await enterpriseSql();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    json(res, message === "GUEST_IDENTITY_REQUIRED" || message === "GUEST_IDENTITY_REJECTED" ? 401 : 503, { state: "GUEST_IDENTITY_REQUIRED", releaseAuthorized: false });
    return;
  }

  let runnerBase: URL;
  try { runnerBase = await executionVerifiedRunner(); }
  catch { json(res, 503, { state: "GUEST_RUNNER_NOT_EXECUTION_VERIFIED", executionEnabled: false, releaseAuthorized: false }); return; }

  const runId = randomUUID();
  let binding: CustomerGuestGrantBinding | null = null;
  try {
    const rows = await sql`
      SELECT * FROM solvex_enterprise.reserve_customer_guest_test_run(
        ${visitor.tenant_id}, ${sessionId}::uuid, ${runId}::uuid
      )
    `;
    const resultRows = rows as unknown as Record<string, unknown>[];
    if (resultRows.length !== 1) { json(res, 404, { state: "CUSTOMER_GUEST_SESSION_NOT_FOUND_OR_EXPIRED", releaseAuthorized: false }); return; }
    const row = resultRows[0];
    binding = {
      grantId: String(row.grant_id), customerTenantId: String(row.customer_tenant_id),
      solutionJobId: String(row.solution_job_id), artifactId: String(row.artifact_id),
      artifactSha256: String(row.artifact_sha256), artifactObjectKey: String(row.artifact_object_key),
      storageProfile: String(row.storage_profile), artifactFormat: "quickjs-function-body-v1",
      runtimePolicySha256: String(row.runtime_policy_sha256), maxRuns: 0, expiresAt: "",
    };
    const store = createS3EnterpriseArtifactStore("SOLVEX_ENTERPRISE_ARTIFACT");
    const artifactBytes = await store.get({ tenantId: binding.customerTenantId, objectKey: binding.artifactObjectKey, expectedSha256: binding.artifactSha256 });
    if (artifactBytes.length < 1 || artifactBytes.length > MAX_GUEST_ARTIFACT_BYTES) throw new Error("GUEST_ARTIFACT_SIZE_REJECTED");
    const productLabel = `customer-job:${binding.solutionJobId}`;
    const dispatch = createGuestRunnerDispatchToken({
      tenantId: visitor.tenant_id, sessionId, runId, productId: productLabel,
      sourceTenantId: binding.customerTenantId, artifactSha256: binding.artifactSha256, artifactObjectKey: binding.artifactObjectKey,
    });
    const response = await fetch(new URL("/execute", runnerBase), {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ dispatch: dispatch.token, testInput: guestInput }), signal: AbortSignal.timeout(45_000),
    });
    const runnerReceipt = await response.json().catch(() => null) as Record<string, unknown> | null;
    if ((response.status !== 200 && response.status !== 422) || !runnerReceipt ||
        runnerReceipt.tenantId !== visitor.tenant_id || runnerReceipt.sessionId !== sessionId || runnerReceipt.runId !== runId ||
        runnerReceipt.productId !== productLabel || runnerReceipt.artifactSha256 !== binding.artifactSha256 ||
        runnerReceipt.sandboxPolicySha256 !== required("SOLVEX_GUEST_SANDBOX_POLICY_SHA256") ||
        runnerReceipt.independentVerification !== "NOT_PERFORMED" || runnerReceipt.releaseAuthorized !== false ||
        runnerReceipt.marketplaceAuthorized !== false || runnerReceipt.paymentsEnabled !== false) {
      throw new Error("GUEST_RUNTIME_RESULT_NOT_CONFIRMED");
    }
    const receipt: Record<string, unknown> = {
      contract: "SOLVEX_CUSTOMER_GUEST_STAGE4_RECEIPT_V1", tenantId: visitor.tenant_id,
      customerTenantId: binding.customerTenantId, solutionJobId: binding.solutionJobId, grantId: binding.grantId,
      sessionId, runId, artifactSha256: binding.artifactSha256, runtimePolicySha256: binding.runtimePolicySha256,
      status: runnerReceipt.passed === true ? "SUCCEEDED" : "FAILED", passed: runnerReceipt.passed === true,
      runner: runnerReceipt.runner, runnerReceiptId: runnerReceipt.receiptId ?? null, exitCode: runnerReceipt.exitCode ?? null,
      timedOut: runnerReceipt.timedOut === true, oomKilled: runnerReceipt.oomKilled === true,
      output: typeof runnerReceipt.output === "string" ? runnerReceipt.output : "", error: runnerReceipt.error ?? runnerReceipt.reason ?? null,
      independentVerification: "NOT_PERFORMED", approvalAuthorized: false, purchaseAuthorized: false,
      publicationAuthorized: false, releaseAuthorized: false, marketplaceAuthorized: false, paymentsEnabled: false,
      createdAt: new Date().toISOString(),
    };
    const outcome = runnerReceipt.passed === true ? "succeeded" : "failed" as const;
    const persisted = await persistCustomerStage4Receipt(sql, visitor.tenant_id, runId, receipt, outcome);
    json(res, 200, { state: "CUSTOMER_GUEST_STAGE4_COMPLETE", receipt: { ...receipt, receiptId: persisted.receiptId, receiptSha256: persisted.receiptSha256 }, purchaseAuthorized: false, releaseAuthorized: false, sourceDownloadAllowed: false });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "GUEST_RUNTIME_FAILURE";
    const receipt: Record<string, unknown> = {
      contract: "SOLVEX_CUSTOMER_GUEST_STAGE4_RECEIPT_V1", tenantId: visitor.tenant_id, customerTenantId: binding?.customerTenantId ?? null,
      solutionJobId: binding?.solutionJobId ?? null, grantId: binding?.grantId ?? null, sessionId, runId,
      artifactSha256: binding?.artifactSha256 ?? null, status: "BLOCKED",
      passed: false, error: reason === "GUEST_ARTIFACT_SIZE_REJECTED" ? reason : "GUEST_RUNTIME_RESULT_NOT_CONFIRMED",
      independentVerification: "NOT_PERFORMED", approvalAuthorized: false, purchaseAuthorized: false,
      publicationAuthorized: false, releaseAuthorized: false, createdAt: new Date().toISOString(),
    };
    try { if (binding) { const persisted = await persistCustomerStage4Receipt(sql, visitor.tenant_id, runId, receipt, "blocked"); (receipt as Record<string, unknown>).receiptId = persisted.receiptId; (receipt as Record<string, unknown>).receiptSha256 = persisted.receiptSha256; } } catch { /* fail closed; never report an unpersisted success */ }
    json(res, 503, { state: "CUSTOMER_GUEST_STAGE4_FAILED", receipt, releaseAuthorized: false });
  }
});

router.post("/kinetic/guest-preview/sessions", async (req, res) => {
  if (process.env.SOLVEX_GUEST_EXECUTION_ENABLED !== "true") {
    json(res, 503, { state: "GUEST_PREVIEW_DISABLED", executionEnabled: false, releaseAuthorized: false });
    return;
  }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).sort().join(",") !== "productId" || !isUuid(req.body.productId)) {
    json(res, 400, { state: "INVALID_GUEST_SESSION_REQUEST", releaseAuthorized: false });
    return;
  }
  try {
    const { visitor } = await guestVisitor(req);
    const sql = await enterpriseSql();
    const binding = await approvedCatalogBinding(sql, req.body.productId);
    if (!binding || binding.artifact_format !== "quickjs-function-body-v1" ||
        binding.runtime_policy_sha256 !== QUICKJS_POLICY_SHA256 ||
        !/^[a-f0-9]{64}$/.test(binding.artifact_sha256) ||
        !Number.isInteger(Number(binding.max_guest_runs)) ||
        Number(binding.max_guest_runs) < 1 || Number(binding.max_guest_runs) > 20) {
      json(res, 404, { state: "GUEST_PRODUCT_NOT_APPROVED_FOR_TESTING", releaseAuthorized: false });
      return;
    }
    const sessionId = randomUUID();
    const expiry = new Date(Math.min(Date.now() + 15 * 60 * 1000, Date.parse(visitor.expires_at)));
    const tokenHash = sha256(`${visitor.id}:${sessionId}:${binding.product_id}`);
    const rows = await sql`
      WITH tenant_context AS MATERIALIZED (
        SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)
      ),
      inserted AS (
        INSERT INTO solvex_enterprise.guest_test_sessions
          (id, tenant_id, product_id, artifact_sha256, token_hash, status, expires_at, max_runs, runs_used)
        SELECT ${sessionId}::uuid, ${visitor.tenant_id}, ${binding.product_id}::uuid,
               ${binding.artifact_sha256}, ${tokenHash}, 'active',
               ${expiry.toISOString()}::timestamptz, ${Number(binding.max_guest_runs)}, 0
          FROM tenant_context
        RETURNING id, expires_at, max_runs
      )
      SELECT id, expires_at, max_runs FROM inserted
    `;
    const sessionRows = rows as unknown as Record<string, unknown>[];
    if (sessionRows.length !== 1) throw new Error("GUEST_SESSION_NOT_CREATED");
    json(res, 201, {
      state: "GUEST_TEST_SESSION_CREATED",
      sessionId: String(sessionRows[0].id),
      productId: binding.product_id,
      expiresAt: new Date(String(sessionRows[0].expires_at)).toISOString(),
      maxRuns: Number(sessionRows[0].max_runs),
      executionEnabled: true,
      purchaseAuthorized: false,
      releaseAuthorized: false,
      sourceDownloadAllowed: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "GUEST_IDENTITY_REQUIRED" ? 401 :
      message === "GUEST_IDENTITY_REJECTED" ? 401 : 503;
    json(res, status, {
      state: status === 401 ? "GUEST_IDENTITY_REQUIRED" : "GUEST_SESSION_UNAVAILABLE",
      releaseAuthorized: false,
    });
  }
});

router.post("/kinetic/guest-preview/sessions/:sessionId/runs", async (req, res) => {
  if (process.env.SOLVEX_GUEST_EXECUTION_ENABLED !== "true") {
    json(res, 503, { state: "GUEST_PREVIEW_DISABLED", executionEnabled: false, releaseAuthorized: false });
    return;
  }
  const sessionId = req.params.sessionId;
  if (!isUuid(sessionId) || !req.body || typeof req.body !== "object" ||
      Array.isArray(req.body) || Object.keys(req.body).sort().join(",") !== "testInput") {
    json(res, 400, { state: "INVALID_GUEST_RUN_REQUEST", releaseAuthorized: false });
    return;
  }
  let guestInput: Record<string, unknown>;
  try { guestInput = validateGuestTestInput(req.body.testInput); }
  catch {
    json(res, 413, { state: "GUEST_TEST_INPUT_REJECTED", releaseAuthorized: false });
    return;
  }

  let visitor: GuestVisitor;
  let sql: SqlClient;
  try {
    const identity = await guestVisitor(req);
    visitor = identity.visitor;
    sql = await enterpriseSql();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    json(res, message === "GUEST_IDENTITY_REQUIRED" || message === "GUEST_IDENTITY_REJECTED" ? 401 : 503, {
      state: "GUEST_IDENTITY_REQUIRED", releaseAuthorized: false,
    });
    return;
  }

  let runnerBase: URL;
  try {
    runnerBase = new URL(required("SOLVEX_GUEST_RUNNER_URL"));
    const healthResponse = await fetch(new URL("/healthz", runnerBase), {
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    const health = await healthResponse.json().catch(() => null) as Record<string, unknown> | null;
    if (!isGuestRunnerExecutionVerified(healthResponse.status, health)) {
      throw new Error("GUEST_RUNNER_NOT_EXECUTION_VERIFIED");
    }
  } catch {
    json(res, 503, {
      state: "GUEST_RUNNER_NOT_EXECUTION_VERIFIED",
      executionEnabled: false,
      releaseAuthorized: false,
      purchaseAuthorized: false,
    });
    return;
  }

  const runId = randomUUID();
  let binding: CatalogBinding | null = null;
  try {
    const rows = await sql`
      WITH tenant_context AS MATERIALIZED (
        SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)
      ),
      candidate AS MATERIALIZED (
        SELECT s.id AS session_id, s.tenant_id, s.product_id, s.artifact_sha256,
               c.source_tenant_id, c.artifact_object_key, c.artifact_format,
               c.runtime_policy_sha256, c.max_guest_runs
          FROM solvex_enterprise.guest_test_sessions s
          JOIN solvex_enterprise.guest_test_catalog_bindings c
            ON c.product_id = s.product_id AND c.artifact_sha256 = s.artifact_sha256
          JOIN storefront.products p ON p.id = s.product_id
          CROSS JOIN tenant_context
         WHERE s.id = ${sessionId}::uuid
           AND s.tenant_id = ${visitor.tenant_id}
           AND s.status = 'active'
           AND s.expires_at > NOW()
           AND s.runs_used < s.max_runs
           AND c.approval_status = 'approved'
           AND c.revoked_at IS NULL
           AND p.is_active = TRUE
         FOR UPDATE OF s
      ),
      session_bump AS (
        UPDATE solvex_enterprise.guest_test_sessions s
           SET runs_used = s.runs_used + 1
          FROM candidate c
         WHERE s.id = c.session_id AND s.tenant_id = c.tenant_id
           AND s.status = 'active' AND s.expires_at > NOW()
           AND s.runs_used < s.max_runs
        RETURNING s.id
      ),
      inserted AS (
        INSERT INTO solvex_enterprise.guest_test_runs
          (id, tenant_id, session_id, product_id, artifact_sha256, status, started_at)
        SELECT ${runId}::uuid, c.tenant_id, c.session_id, c.product_id,
               c.artifact_sha256, 'queued', NULL
          FROM candidate c
          JOIN session_bump b ON b.id = c.session_id
        RETURNING id, tenant_id, session_id, product_id, artifact_sha256
      )
      SELECT i.id AS run_id, c.session_id, c.tenant_id, c.product_id,
             c.source_tenant_id, c.artifact_sha256, c.artifact_object_key,
             c.artifact_format, c.runtime_policy_sha256
        FROM inserted i
        JOIN candidate c ON c.session_id = i.session_id
    `;
    const runRows = rows as unknown as Record<string, unknown>[];
    if (runRows.length !== 1) {
      json(res, 404, { state: "GUEST_SESSION_NOT_FOUND_OR_EXPIRED", releaseAuthorized: false });
      return;
    }
    const row = runRows[0];
    binding = {
      product_id: String(row.product_id),
      source_tenant_id: String(row.source_tenant_id),
      artifact_sha256: String(row.artifact_sha256),
      artifact_object_key: String(row.artifact_object_key),
      artifact_format: String(row.artifact_format),
      runtime_policy_sha256: String(row.runtime_policy_sha256),
      max_guest_runs: 0,
    };

    const store = createS3EnterpriseArtifactStore("SOLVEX_ENTERPRISE_ARTIFACT");
    const artifactBytes = await store.get({
      tenantId: binding.source_tenant_id,
      objectKey: binding.artifact_object_key,
      expectedSha256: binding.artifact_sha256,
    });
    if (artifactBytes.length < 1 || artifactBytes.length > MAX_GUEST_ARTIFACT_BYTES) {
      throw new Error("GUEST_ARTIFACT_SIZE_REJECTED");
    }
    const dispatch = createGuestRunnerDispatchToken({
      tenantId: visitor.tenant_id,
      sessionId,
      runId,
      productId: binding.product_id,
      sourceTenantId: binding.source_tenant_id,
      artifactSha256: binding.artifact_sha256,
      artifactObjectKey: binding.artifact_object_key,
    });
    const runnerUrl = new URL("/execute", runnerBase);
    const response = await fetch(runnerUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dispatch: dispatch.token, testInput: guestInput }),
      signal: AbortSignal.timeout(45_000),
    });
    const runnerReceipt = await response.json().catch(() => null) as Record<string, unknown> | null;
    if ((response.status !== 200 && response.status !== 422) || !runnerReceipt ||
        runnerReceipt.tenantId !== visitor.tenant_id || runnerReceipt.sessionId !== sessionId ||
        runnerReceipt.runId !== runId || runnerReceipt.productId !== binding.product_id ||
        runnerReceipt.artifactSha256 !== binding.artifact_sha256 ||
        runnerReceipt.sandboxPolicySha256 !== required("SOLVEX_GUEST_SANDBOX_POLICY_SHA256") ||
        runnerReceipt.independentVerification !== "NOT_PERFORMED" ||
        runnerReceipt.releaseAuthorized !== false || runnerReceipt.marketplaceAuthorized !== false ||
        runnerReceipt.paymentsEnabled !== false) {
      throw new Error("GUEST_RUNTIME_RESULT_NOT_CONFIRMED");
    }
    const receipt = {
      contract: "SOLVEX_GUEST_PREVIEW_RECEIPT_V1",
      tenantId: visitor.tenant_id,
      sessionId,
      runId,
      productId: binding.product_id,
      artifactSha256: binding.artifact_sha256,
      runtimePolicySha256: binding.runtime_policy_sha256,
      status: runnerReceipt.passed === true ? "SUCCEEDED" : "FAILED",
      passed: runnerReceipt.passed === true,
      runner: runnerReceipt.runner,
      exitCode: runnerReceipt.exitCode ?? null,
      timedOut: runnerReceipt.timedOut === true,
      oomKilled: runnerReceipt.oomKilled === true,
      output: typeof runnerReceipt.output === "string" ? runnerReceipt.output : "",
      error: runnerReceipt.error ?? runnerReceipt.reason ?? null,
      independentVerification: "NOT_PERFORMED",
      releaseAuthorized: false,
      purchaseAuthorized: false,
      sourceDownloadAllowed: false,
      marketplaceAuthorized: false,
      paymentsEnabled: false,
      createdAt: new Date().toISOString(),
    };
    json(res, 200, {
      state: "GUEST_PREVIEW_COMPLETE",
      receipt,
      purchaseAuthorized: false,
      releaseAuthorized: false,
      sourceDownloadAllowed: false,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "GUEST_RUNTIME_FAILURE";
    const receipt = {
      contract: "SOLVEX_GUEST_PREVIEW_RECEIPT_V1",
      tenantId: visitor.tenant_id, sessionId, runId,
      productId: binding?.product_id ?? null,
      artifactSha256: binding?.artifact_sha256 ?? null,
      status: "BLOCKED", passed: false,
      error: reason === "GUEST_ARTIFACT_SIZE_REJECTED" ? reason : "GUEST_RUNTIME_RESULT_NOT_CONFIRMED",
      independentVerification: "NOT_PERFORMED",
      releaseAuthorized: false, purchaseAuthorized: false,
      sourceDownloadAllowed: false, createdAt: new Date().toISOString(),
    };
    try { await persistRunReceipt(sql, visitor.tenant_id, runId, receipt, "blocked"); } catch { /* fail closed; no success response */ }
    json(res, 503, { state: "GUEST_PREVIEW_FAILED", receipt, releaseAuthorized: false });
  }
});

export default router;

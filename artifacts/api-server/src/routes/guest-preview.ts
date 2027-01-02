import { Router, type Request, type Response } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { createS3EnterpriseArtifactStore } from "../../../../src/enterprise/artifact-store.js";
import { createGuestRunnerDispatchToken } from "../../../../src/enterprise/guest-runner-dispatch.js";
import { extractSoftwareArtifactWorkerCandidate } from "../../../../src/enterprise/software-artifact-result.js";
import { persistEnterpriseSoftwareArtifactCandidate } from "../../../../src/enterprise/software-artifact-persistence.js";
import { NeonMmtiTrackQueue } from "../../../../src/enterprise/NeonMmtiTrackQueue.js";
import { verifyGuestReceiptSignature } from "../../../../src/enterprise/guest-receipt-signature.js";
import { buildGuestTestInputEvidence, redactGuestReceiptForStorage } from "../../../../src/enterprise/guest-input-evidence.js";
import { executeQuickJsGuestArtifact } from "../../../../src/security/QuickJsGuestSandbox.js";
import { parseGuestTestGrantToken } from "../../../../src/enterprise/guest-test-grants.js";
import { withTenantContext } from "../../../../src/enterprise/tenant-context.js";
import {
  createGuestWorkspaceSession, resolveGuestWorkspaceSession, reserveGuestWorkspaceSubmission,
} from "../../../../src/enterprise/guest-workspace-sessions.js";
import {
  createEnterpriseProblem, validateEnterpriseProblem, listEnterpriseProblems,
  EnterprisePersistenceUnavailable,
} from "../../../../src/enterprise/persistence.js";
import {
  authorizeEnterpriseCustomerTrial, createEnterpriseSolutionJob, getEnterpriseSolutionJob, getCurrentEnterpriseJobLeaseFence,
  loadEnterpriseWorkItem, reserveEnterpriseSolutionJobDispatch, blockEnterpriseSolutionJobDispatch,
  createEnterpriseCustomerGuestTestGrant, getEnterpriseCustomerEvidence, recordEnterpriseIntegrityAssessment, recordEnterpriseVerifierAttestation, EnterpriseSolutionJobConflict, EnterpriseSolutionJobUnavailable,
} from "../../../../src/enterprise/solution-jobs.js";
import {
  probeEnterpriseWorkerReadiness, dispatchEnterpriseSolutionJobRemote, dispatchEnterpriseSoftwareArtifactBuildRemote, authorizeCompletedEnterpriseDispatch, EnterpriseRemoteWorkerDispatchError,
} from "../../../../src/enterprise/worker.js";
import { createEnterpriseWorkerDispatchToken, createEnterpriseArtifactBuildDispatchToken } from "../../../../src/enterprise/worker-dispatch-issuer.js";
import { requestIndependentIntegrityAssessment, enterpriseVerifierTrust, mayRequestIndependentAssessment } from "../../../../src/enterprise/http.js";
import { verifyEnterpriseVerifierAttestation } from "../../../../src/enterprise/verifier-boundary.js";

type GuestVisitor = { id: string; tenant_id: string; expires_at: string };
type CatalogBinding = {
  product_id: string;
  source_tenant_id: string;
  artifact_sha256: string;
  artifact_object_key: string;
  artifact_format: string;
  runtime_policy_sha256: string;
  max_guest_runs: number;
  grant_id?: string;
  solution_job_id?: string;
  candidate_id?: string;
  grant_token_sha256?: string;
  storage_profile?: string;
};

const router = Router();
type SqlClient = ReturnType<typeof neon>;
const QUICKJS_POLICY_SHA256 = "86f56bd7bec525327bf272f9169b3f320ec910d6aa53b7a00bff95bc547ab6ad";
const MAX_GUEST_INPUT_BYTES = 64 * 1024;
const MAX_GUEST_ARTIFACT_BYTES = 10 * 1024 * 1024;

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
export function parseGuestRunnerUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("GUEST_RUNNER_TLS_REQUIRED");
  return url;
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
export function validateGuestRunnerReceiptEvidence(
  value: unknown,
  testInput: Record<string, unknown>,
  expected: { sandboxImage: string; artifactSha256: string; sandboxPolicySha256: string; fingerprintKey: string },
): {
  sourceSha256: string;
  sandboxImage: string;
  sandboxPolicySha256: string;
  executionDurationMs: number;
  testInputEvidence: ReturnType<typeof buildGuestTestInputEvidence>;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GUEST_RUNTIME_RESULT_NOT_CONFIRMED");
  const receipt = value as Record<string, unknown>;
  const expectedInputEvidence = buildGuestTestInputEvidence(testInput, expected.fingerprintKey);
  if (!receipt.testInputEvidence || typeof receipt.testInputEvidence !== "object" || Array.isArray(receipt.testInputEvidence) ||
      JSON.stringify(receipt.testInputEvidence) !== JSON.stringify(expectedInputEvidence)) {
    throw new Error("GUEST_RUNTIME_INPUT_EVIDENCE_MISMATCH");
  }
  if (!/^\S+@sha256:[a-f0-9]{64}$/i.test(expected.sandboxImage) || receipt.sandboxImage !== expected.sandboxImage ||
      receipt.sourceSha256 !== expected.artifactSha256 || receipt.sandboxPolicySha256 !== expected.sandboxPolicySha256) {
    throw new Error("GUEST_RUNTIME_PINNED_EVIDENCE_MISMATCH");
  }
  if (typeof receipt.executionDurationMs !== "number" || !Number.isSafeInteger(receipt.executionDurationMs) || receipt.executionDurationMs < 0) {
    throw new Error("GUEST_RUNTIME_DURATION_INVALID");
  }
  if (receipt.verificationStatus !== "AWAITING_VERIFICATION" || receipt.independentVerification !== "NOT_PERFORMED" ||
      receipt.releaseAuthorized !== false || receipt.marketplaceAuthorized !== false || receipt.paymentsEnabled !== false) {
    throw new Error("GUEST_RUNTIME_VERIFICATION_BOUNDARY_INVALID");
  }
  const receiptKeys = process.env.SOLVEX_GUEST_RUNNER_RECEIPT_PUBLIC_KEYS?.trim();
  if (receiptKeys) {
    let parsed: unknown;
    try { parsed = JSON.parse(receiptKeys); } catch { throw new Error("GUEST_RUNTIME_RECEIPT_KEYS_INVALID"); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
        !verifyGuestReceiptSignature(receipt, parsed as Record<string, string>)) {
      throw new Error("GUEST_RUNTIME_RECEIPT_SIGNATURE_INVALID");
    }
  }
  return {
    sourceSha256: expected.artifactSha256,
    sandboxImage: expected.sandboxImage,
    sandboxPolicySha256: expected.sandboxPolicySha256,
    executionDurationMs: receipt.executionDurationMs,
    testInputEvidence: expectedInputEvidence,
  };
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
  if (token.startsWith("sgw1.")) {
    const sql = await enterpriseSql();
    const session = await resolveGuestWorkspaceSession(sql, token);
    return { token, visitor: session };
  }
  if (token.length < 100 || token.length > 8192) throw new Error("GUEST_IDENTITY_REQUIRED");
  const base = required("SOLVEX_GUEST_DATA_API_URL").replace(/\/$/, "");
  const response = await fetch(`${base}/rpc/register_guest_visitor`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json", "content-profile": "solvex_guest_api" },
    body: "{}",
    signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`GUEST_IDENTITY_REJECTED_HTTP_${response.status}`);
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
async function approvedCustomerGrant(
  sql: SqlClient,
  claims: ReturnType<typeof parseGuestTestGrantToken>["claims"],
  tokenHash: string,
): Promise<CatalogBinding | null> {
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenantId}, true) AS tenant_id
    )
    SELECT 'job:' || j.id::text AS product_id,
           g.tenant_id AS source_tenant_id,
           g.artifact_sha256,
           g.object_key AS artifact_object_key,
           g.artifact_format,
           g.runtime_policy_sha256,
           g.max_runs AS max_guest_runs,
           g.id::text AS grant_id,
           j.id::text AS solution_job_id,
           g.candidate_id::text AS candidate_id,
           g.token_sha256 AS grant_token_sha256,
           g.storage_profile
      FROM solvex_enterprise.guest_test_grants g
      JOIN solvex_enterprise.solution_jobs j
        ON j.tenant_id = g.tenant_id AND j.id = g.solution_job_id
      JOIN solvex_enterprise.problem_submissions p
        ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
      JOIN solvex_enterprise.solution_job_jit_candidates c
        ON c.tenant_id = g.tenant_id AND c.solution_job_id = g.solution_job_id
       AND c.id = g.candidate_id AND c.candidate_sha256 = g.artifact_sha256
       AND c.object_key = g.object_key AND c.storage_profile = g.storage_profile
       AND c.runtime_policy_sha256 = g.runtime_policy_sha256
       AND c.source_sha256 = j.source_sha256
      CROSS JOIN tenant_context
     WHERE g.tenant_id = tenant_context.tenant_id
       AND g.id = ${claims.grantId}::uuid
       AND g.token_sha256 = ${tokenHash}
       AND g.solution_job_id = ${claims.jobId}::uuid
       AND g.candidate_id = ${claims.candidateId}::uuid
       AND g.artifact_sha256 = ${claims.artifactSha256}
       AND g.status = 'active' AND g.revoked_at IS NULL
       AND g.expires_at > NOW()
       AND g.expires_at = ${claims.expiresAt}::timestamptz
       AND j.status = 'REVIEW_REQUIRED'
       AND j.source_sha256 = c.source_sha256
       AND j.created_by = g.authorized_by
       AND p.submitted_by = g.authorized_by
       AND c.content_type = 'text/plain'
       AND c.artifact_format = 'node-esm-default-function-v1'
       AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
             WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
               AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
       AND NOT EXISTS (
         SELECT 1 FROM solvex_enterprise.solution_job_verifications v
          WHERE v.tenant_id = j.tenant_id AND v.solution_job_id = j.id
       )
     LIMIT 1
  `);
  const resultRows = rows as unknown as Record<string, unknown>[];
  return resultRows.length === 1 ? resultRows[0] as unknown as CatalogBinding : null;
}
async function persistCustomerTestReceipt(
  sql: SqlClient,
  binding: CatalogBinding,
  sessionId: string,
  runId: string,
  receipt: Record<string, unknown>,
  outcome: "SUCCEEDED" | "FAILED" | "BLOCKED",
): Promise<void> {
  if (!binding.grant_id || !binding.solution_job_id || !binding.candidate_id) return;
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${binding.source_tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${binding.source_tenant_id}, true)
    ),
    inserted AS (
      INSERT INTO solvex_enterprise.solution_job_customer_test_receipts
        (id, tenant_id, solution_job_id, grant_id, candidate_id, artifact_sha256,
         guest_session_id, guest_run_id, outcome, passed, receipt)
      SELECT ${randomUUID()}::uuid, ${binding.source_tenant_id},
             ${binding.solution_job_id}::uuid, ${binding.grant_id}::uuid,
             ${binding.candidate_id}::uuid, ${binding.artifact_sha256}, ${sessionId}::uuid, ${runId}::uuid,
             ${outcome}, ${outcome === "SUCCEEDED" && receipt.passed === true},
             ${JSON.stringify(receipt)}::jsonb
        FROM tenant_context
      ON CONFLICT (tenant_id, guest_run_id) DO NOTHING
      RETURNING id
    )
    SELECT id FROM inserted
  `);
  const resultRows = rows as unknown as Record<string, unknown>[];
  if (resultRows.length !== 1) throw new Error("CUSTOMER_TEST_RECEIPT_PERSISTENCE_FAILED");
}

async function persistRunReceipt(sql: SqlClient, tenantId: string, runId: string, receipt: Record<string, unknown>, status: "succeeded" | "failed" | "blocked"): Promise<void> {
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`, sql`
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
  `);
  const resultRows = rows as unknown as Record<string, unknown>[];
  if (resultRows.length !== 1) throw new Error("GUEST_RUN_RECEIPT_PERSISTENCE_FAILED");
}

router.post("/kinetic/guest-preview/workspace-sessions", async (_req, res) => {
  try {
    const sql = await enterpriseSql();
    const created = await createGuestWorkspaceSession(sql);
    json(res, 201, {
      state: "ANONYMOUS_WORKSPACE_SESSION_CREATED",
      sessionId: created.session.id,
      sessionToken: created.token,
      expiresAt: created.session.expires_at,
      accountRequired: false,
      identityCreated: false,
      purchaseAuthorized: false,
      releaseAuthorized: false,
    });
  } catch (error) {
    console.error("[GUEST-WORKSPACE] session creation unavailable", {
      reason: error instanceof Error ? error.message : "unknown",
    });
    json(res, 503, { state: "ANONYMOUS_WORKSPACE_SESSION_UNAVAILABLE", accountRequired: false, releaseAuthorized: false });
  }
});

async function startGuestCustomerTrial(
  principal: { tenantId: string; userId: string },
  problemId: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const readiness = await probeEnterpriseWorkerReadiness();
  if (readiness.status !== "CONFIGURED") {
    return { status: 503, body: {
      state: "CUSTOMER_TRIAL_WORKER_NOT_READY", problemId,
      workerState: readiness.state, workerMissing: readiness.missing,
      trialAuthorized: false, productionReleaseAuthorized: false, deliveryAuthorized: false,
    } };
  }
  await authorizeEnterpriseCustomerTrial(principal, problemId);
  const job = await createEnterpriseSolutionJob(principal, problemId);
  if (job.status !== "QUEUED") {
    return { status: 200, body: {
      state: "CUSTOMER_TRIAL_ALREADY_ACTIVE", problemId, jobId: String(job.id),
      jobStatus: String(job.status), trialScope: "BOUNDED_PRE_PURCHASE_CANDIDATE_TEST",
      productionReleaseAuthorized: false, publicationAuthorized: false,
      deliveryAuthorized: false, paymentsEnabled: false,
    } };
  }
  const workItem = await loadEnterpriseWorkItem({ tenantId: principal.tenantId }, String(job.id), "runtime");
  if (!workItem) {
    return { status: 503, body: {
      state: "CUSTOMER_TRIAL_QUEUED_WORK_ITEM_UNAVAILABLE", problemId,
      jobId: String(job.id), productionReleaseAuthorized: false, deliveryAuthorized: false,
    } };
  }
  const dispatch = createEnterpriseWorkerDispatchToken({
    tenantId: principal.tenantId,
    jobId: String(job.id),
    workItem: workItem as Parameters<typeof createEnterpriseWorkerDispatchToken>[0]["workItem"],
  });
  await reserveEnterpriseSolutionJobDispatch({
    tenantId: principal.tenantId, jobId: String(job.id),
    workerId: dispatch.claims.worker_id, workerProfile: dispatch.claims.worker_profile,
    sourceSha256: dispatch.claims.source_sha256,
  });
  void dispatchEnterpriseSolutionJobRemote(dispatch.token, String(job.id)).catch(async error => {
    const failure = error instanceof EnterpriseRemoteWorkerDispatchError
      ? { workerStatus: error.status, workerState: error.state, workerFailureStage: error.failureStage }
      : { workerState: "WORKER_DISPATCH_UNCONFIRMED" };
    console.error("[GUEST-WORKSPACE] enterprise worker dispatch failed", { ...failure, jobId: job.id });
    try {
      await blockEnterpriseSolutionJobDispatch({
        tenantId: principal.tenantId, jobId: String(job.id),
        workerId: dispatch.claims.worker_id, sourceSha256: dispatch.claims.source_sha256,
      });
    } catch (blockError) {
      console.error("[GUEST-WORKSPACE] could not persist worker dispatch block", {
        jobId: job.id, reason: blockError instanceof Error ? blockError.message : "unknown",
      });
    }
  });
  return { status: 202, body: {
    state: "CUSTOMER_TRIAL_DISPATCHED", problemId, jobId: String(job.id),
    jobStatus: "RUNNING", workerDispatch: "ACCEPTED_FOR_EXECUTION",
    pipelineStagesInitialized: job.initialized_stages,
    trialScope: "BOUNDED_PRE_PURCHASE_CANDIDATE_TEST",
    productionReleaseAuthorized: false, publicationAuthorized: false,
    deliveryAuthorized: false, paymentsEnabled: false,
  } };
}

function guestPrincipal(visitor: GuestVisitor): { tenantId: string; userId: string } {
  // This actor reference is derived from the short-lived session, not a user account or login.
  return { tenantId: visitor.tenant_id, userId: `guest-session:${visitor.id}` };
}

router.get("/kinetic/guest-preview/workspace-sessions/:sessionId/catalog", async (req, res) => {
  let visitor: GuestVisitor;
  try {
    visitor = (await guestVisitor(req)).visitor;
  } catch {
    json(res, 401, { state: "ANONYMOUS_WORKSPACE_SESSION_REQUIRED", solutions: [] });
    return;
  }
  if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id) {
    json(res, 404, { state: "GUEST_WORKSPACE_SESSION_NOT_FOUND" });
    return;
  }
  try {
    const sql = await enterpriseSql();
    const rows = await sql`
      SELECT p.id::text AS "productId", p.sku, p.name
        FROM solvex_enterprise.guest_test_catalog_bindings c
        JOIN storefront.products p ON p.id = c.product_id
       WHERE c.approval_status = 'approved'
         AND c.revoked_at IS NULL
         AND p.is_active = TRUE
       ORDER BY p.name ASC
       LIMIT 50
    `;
    json(res, 200, {
      state: "APPROVED_GUEST_TEST_CATALOG",
      solutions: rows.map(row => ({
        productId: String(row.productId),
        sku: String(row.sku),
        name: String(row.name),
      })),
      accountRequired: false,
      purchaseAuthorized: false,
      releaseAuthorized: false,
    });
  } catch {
    json(res, 503, { state: "GUEST_TEST_CATALOG_UNAVAILABLE", solutions: [] });
  }
});

router.post("/kinetic/guest-preview/workspace-sessions/:sessionId/problems", async (req, res) => {
  let visitor: GuestVisitor;
  let sql: SqlClient;
  try {
    visitor = (await guestVisitor(req)).visitor;
    sql = await enterpriseSql();
  } catch {
    json(res, 401, { state: "ANONYMOUS_WORKSPACE_SESSION_REQUIRED", releaseAuthorized: false });
    return;
  }
  if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id) {
    json(res, 404, { state: "GUEST_WORKSPACE_SESSION_NOT_FOUND", releaseAuthorized: false });
    return;
  }
  let input: ReturnType<typeof validateEnterpriseProblem>;
  try { input = validateEnterpriseProblem(req.body); }
  catch (error) {
    json(res, 400, { state: "INVALID_GUEST_PROBLEM", reason: error instanceof Error ? error.message : "INVALID_REQUEST" });
    return;
  }
  const principal = guestPrincipal(visitor);
  try {
    await reserveGuestWorkspaceSubmission(sql, visitor);
    const problem = await createEnterpriseProblem(principal, input);
    let trial: { status: number; body: Record<string, unknown> };
    try {
      trial = await startGuestCustomerTrial(principal, problem.id);
    } catch (error) {
      const conflict = error instanceof EnterpriseSolutionJobConflict;
      const unavailable = error instanceof EnterpriseSolutionJobUnavailable || error instanceof EnterprisePersistenceUnavailable;
      trial = { status: conflict ? 409 : 503, body: {
        state: conflict ? "CUSTOMER_TRIAL_NOT_STARTED" : unavailable ? "CUSTOMER_TRIAL_BLOCKED" : "CUSTOMER_TRIAL_NOT_CONFIRMED",
        problemId: problem.id,
        reason: error instanceof Error ? error.message : "CUSTOMER_TRIAL_NOT_CONFIRMED",
        productionReleaseAuthorized: false,
      } };
    }
    json(res, trial.status, {
      ...trial.body,
      problem: {
        id: problem.id, title: problem.title, industry: problem.industry,
        status: problem.status, createdAt: problem.created_at,
      },
      accountRequired: false, identityCreated: false,
      purchaseAuthorized: false, releaseAuthorized: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "GUEST_PROBLEM_PERSISTENCE_FAILED";
    const limited = message.includes("LIMIT") || message.includes("EXPIRED");
    json(res, limited ? 429 : 503, {
      state: limited ? "GUEST_WORKSPACE_LIMIT_REACHED" : "GUEST_PROBLEM_PERSISTENCE_BLOCKED",
      reason: message, releaseAuthorized: false,
    });
  }
});

router.get("/kinetic/guest-preview/workspace-sessions/:sessionId/problems", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id) {
      json(res, 404, { state: "GUEST_WORKSPACE_SESSION_NOT_FOUND" });
      return;
    }
    const problems = await listEnterpriseProblems(guestPrincipal(visitor), 20);
    json(res, 200, {
      state: "GUEST_WORKSPACE_PROBLEM_HISTORY",
      problems: problems.map(problem => ({
        id: problem.id, title: problem.title, industry: problem.industry,
        status: problem.status, createdAt: problem.created_at,
        jobId: problem.solution_job_id ?? null, jobStatus: problem.solution_job_status ?? null,
      })),
    });
  } catch {
    json(res, 503, { state: "GUEST_WORKSPACE_PROBLEM_HISTORY_UNAVAILABLE" });
  }
});

router.get("/kinetic/guest-preview/workspace-sessions/:sessionId/problems/:problemId", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id || !isUuid(req.params.problemId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_PROBLEM_NOT_FOUND" });
      return;
    }
    const principal = guestPrincipal(visitor);
    const problems = await listEnterpriseProblems(principal, 20);
    const problem = problems.find(item => item.id === req.params.problemId);
    if (!problem) {
      json(res, 404, { state: "GUEST_WORKSPACE_PROBLEM_NOT_FOUND" });
      return;
    }
    const job = problem.solution_job_id
      ? await getEnterpriseSolutionJob({ tenantId: visitor.tenant_id }, problem.solution_job_id)
      : null;
    json(res, 200, {
      state: "GUEST_WORKSPACE_PROBLEM_READBACK",
      problem: {
        id: problem.id, title: problem.title, industry: problem.industry,
        status: problem.status, createdAt: problem.created_at,
      },
      job: job ? {
        id: String(job.id), status: String(job.status),
        sourceSha256: job.source_sha256 ?? null,
        jitCandidateId: job.jit_candidate_id ?? null,
        jitCandidateSha256: job.jit_candidate_sha256 ?? null,
        jitCandidateFormat: job.jit_candidate_format ?? null,
        stages: job.stages, guestTestAvailable: job.guest_test_available === true,
      } : null,
      purchaseAuthorized: false, publicationAuthorized: false, releaseAuthorized: false,
    });
  } catch {
    json(res, 503, { state: "GUEST_WORKSPACE_READBACK_UNAVAILABLE" });
  }
});

router.post("/kinetic/guest-preview/workspace-sessions/:sessionId/problems/:problemId/customer-trial", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id || !isUuid(req.params.problemId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_PROBLEM_NOT_FOUND" });
      return;
    }
    const principal = guestPrincipal(visitor);
    const problems = await listEnterpriseProblems(principal, 20);
    if (!problems.some(item => item.id === req.params.problemId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_PROBLEM_NOT_FOUND" });
      return;
    }
    const trial = await startGuestCustomerTrial(principal, req.params.problemId);
    json(res, trial.status, { ...trial.body, accountRequired: false, releaseAuthorized: false });
  } catch (error) {
    const conflict = error instanceof EnterpriseSolutionJobConflict;
    json(res, conflict ? 409 : 503, {
      state: conflict ? "CUSTOMER_TRIAL_NOT_STARTED" : "CUSTOMER_TRIAL_BLOCKED",
      reason: error instanceof Error ? error.message : "CUSTOMER_TRIAL_NOT_CONFIRMED",
      releaseAuthorized: false,
    });
  }
});

router.post("/kinetic/guest-preview/workspace-sessions/:sessionId/jobs/:jobId/build-software-artifact", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id || !isUuid(req.params.jobId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_JOB_NOT_FOUND", pipelineRerun: false, releaseAuthorized: false });
      return;
    }
    const principal = guestPrincipal(visitor);
    const job = await getEnterpriseSolutionJob({ tenantId: visitor.tenant_id }, req.params.jobId);
    if (!job || !mayRequestIndependentAssessment("CUSTOMER", principal.userId, String(job.created_by ?? ""))) {
      json(res, 403, { state: "CUSTOMER_JOB_OWNERSHIP_REQUIRED", pipelineRerun: false, releaseAuthorized: false });
      return;
    }
    if (job.status !== "REVIEW_REQUIRED" || !Array.isArray(job.stages) || job.stages.length !== 21 ||
        job.stages.some((stage: Record<string, unknown>, index: number) => Number(stage.stage_number) !== index + 1 || stage.status !== "PASSED")) {
      json(res, 409, { state: "MOTOROLA_21_STAGE_COMPLETION_REQUIRED", pipelineRerun: false, releaseAuthorized: false });
      return;
    }
    const sql = await enterpriseSql();
    const existing = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)`, sql`SELECT id FROM solvex_enterprise.solution_job_software_artifacts WHERE tenant_id = ${visitor.tenant_id} AND solution_job_id = ${req.params.jobId}::uuid LIMIT 1`);
    if (existing.length > 0) {
      json(res, 200, { state: "SOFTWARE_ARTIFACT_ALREADY_EXISTS", artifactId: String(existing[0].id), pipelineRerun: false, releaseAuthorized: false });
      return;
    }
    const workItem = await loadEnterpriseWorkItem({ tenantId: visitor.tenant_id }, req.params.jobId);
    if (!workItem) {
      json(res, 503, { state: "COMPLETED_JOB_WORK_ITEM_UNAVAILABLE", pipelineRerun: false, releaseAuthorized: false });
      return;
    }
    const readiness = await probeEnterpriseWorkerReadiness();
    if (readiness.status !== "CONFIGURED") {
      json(res, 503, { state: "CUSTOMER_TRIAL_WORKER_NOT_READY", workerState: readiness.state, workerMissing: readiness.missing, pipelineRerun: false, releaseAuthorized: false });
      return;
    }
    const dispatch = createEnterpriseArtifactBuildDispatchToken({
      tenantId: visitor.tenant_id,
      jobId: req.params.jobId,
      workItem: { ...workItem, source_sha256: String(job.source_sha256), stages: job.stages.map((stage: Record<string, unknown>) => ({ stage_number: Number(stage.stage_number), status: String(stage.status) })), existingSoftwareArtifact: false } as Parameters<typeof createEnterpriseArtifactBuildDispatchToken>[0]["workItem"],
    });
    const completedDispatch = await authorizeCompletedEnterpriseDispatch(dispatch.token);
    // Bind this asynchronous build to the lease active when it was authorized.
    const leaseFence = await getCurrentEnterpriseJobLeaseFence(completedDispatch);
    if (!leaseFence) throw new EnterpriseSolutionJobUnavailable("ACTIVE_JOB_LEASE_REQUIRED_FOR_ARTIFACT_PERSISTENCE");
    const result = await dispatchEnterpriseSoftwareArtifactBuildRemote(dispatch.token, req.params.jobId);
    if (result.state === "SOFTWARE_ARTIFACT_BUILD_BLOCKED") {
      json(res, 503, { ...result, pipelineRerun: false, releaseAuthorized: false, publicationAuthorized: false });
      return;
    }
    const candidate = extractSoftwareArtifactWorkerCandidate(result);
    if (!candidate) throw new Error("ANDROID_ARTIFACT_CANDIDATE_MISSING");
    const persisted = await persistEnterpriseSoftwareArtifactCandidate({ dispatch: completedDispatch, manifestInput: candidate.manifest, bytes: candidate.bytes, leaseFence });
    json(res, 201, { state: "SOFTWARE_ARTIFACT_PRIVATE_CANDIDATE_STORED", artifactId: persisted.artifactId, jobId: persisted.jobId, artifactSha256: persisted.artifactSha256, sizeBytes: persisted.sizeBytes, storageProfile: persisted.storageProfile, androidBuild: candidate.manifest.androidBuild, pipelineRerun: false, customerCodeExecuted: false, executionAuthorized: false, published: false, releaseAuthorized: false });
  } catch (error) {
    const conflict = error instanceof EnterpriseSolutionJobConflict;
    const unavailable = error instanceof EnterpriseSolutionJobUnavailable || error instanceof EnterprisePersistenceUnavailable;
    json(res, conflict ? 409 : 503, { state: conflict ? "SOFTWARE_ARTIFACT_BUILD_BLOCKED" : unavailable ? "SOFTWARE_ARTIFACT_BUILD_UNAVAILABLE" : "SOFTWARE_ARTIFACT_BUILD_NOT_CONFIRMED", reason: conflict || unavailable ? (error instanceof Error ? error.message : "SOFTWARE_ARTIFACT_BUILD_NOT_CONFIRMED") : "SOFTWARE_ARTIFACT_BUILD_NOT_CONFIRMED", pipelineRerun: false, executionAuthorized: false, releaseAuthorized: false, publicationAuthorized: false });
  }
});
router.get("/kinetic/guest-preview/workspace-sessions/:sessionId/jobs/:jobId/software-artifact", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id || !isUuid(req.params.jobId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_JOB_NOT_FOUND" });
      return;
    }
    const principal = guestPrincipal(visitor);
    const job = await getEnterpriseSolutionJob({ tenantId: visitor.tenant_id }, req.params.jobId);
    if (!job || !mayRequestIndependentAssessment("CUSTOMER", principal.userId, String(job.created_by ?? ""))) {
      json(res, 403, { state: "CUSTOMER_JOB_OWNERSHIP_REQUIRED" });
      return;
    }
    const sql = await enterpriseSql();
    const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)`, sql`SELECT object_key, artifact_sha256, content_type, size_bytes FROM solvex_enterprise.solution_job_software_artifacts WHERE tenant_id = ${visitor.tenant_id} AND solution_job_id = ${req.params.jobId}::uuid LIMIT 1`);
    if (rows.length !== 1) { json(res, 404, { state: "SOFTWARE_ARTIFACT_NOT_FOUND" }); return; }
    const row = rows[0] as { object_key: string; artifact_sha256: string; content_type: string; size_bytes: number };
    const store = createS3EnterpriseArtifactStore("SOLVEX_ENTERPRISE_ARTIFACT");
    const bytes = await store.get({ tenantId: visitor.tenant_id, objectKey: row.object_key, expectedSha256: row.artifact_sha256 });
    if (bytes.length !== Number(row.size_bytes) || bytes.length < 1 || bytes.length > 40 * 1024 * 1024) {
      json(res, 503, { state: "SOFTWARE_ARTIFACT_INTEGRITY_CHECK_FAILED" });
      return;
    }
    res.status(200);
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", 'attachment; filename="solvex-mobile-motorola.apk"');
    res.setHeader("Content-Length", String(bytes.length));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(bytes);
  } catch {
    json(res, 503, { state: "SOFTWARE_ARTIFACT_DOWNLOAD_UNAVAILABLE" });
  }
});
router.post("/kinetic/guest-preview/workspace-sessions/:sessionId/jobs/:jobId/guest-test-grants", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id || !isUuid(req.params.jobId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_JOB_NOT_FOUND" });
      return;
    }
    const principal = guestPrincipal(visitor);
    const problems = await listEnterpriseProblems(principal, 20);
    if (!problems.some(item => item.solution_job_id === req.params.jobId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_JOB_NOT_FOUND" });
      return;
    }
    const grant = await createEnterpriseCustomerGuestTestGrant(principal, req.params.jobId);
    json(res, 201, { ...grant, accountRequired: false });
  } catch (error) {
    const conflict = error instanceof EnterpriseSolutionJobConflict;
    json(res, conflict ? 409 : 503, {
      state: conflict ? "CUSTOMER_GUEST_TEST_GRANT_BLOCKED" : "CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE",
      reason: error instanceof Error ? error.message : "GUEST_TEST_GRANT_NOT_CONFIRMED",
      releaseAuthorized: false,
    });
  }
});

router.get("/kinetic/guest-preview/workspace-sessions/:sessionId/jobs/:jobId/customer-evidence", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id || !isUuid(req.params.jobId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_JOB_NOT_FOUND" });
      return;
    }
    const principal = guestPrincipal(visitor);
    const problems = await listEnterpriseProblems(principal, 20);
    if (!problems.some(item => item.solution_job_id === req.params.jobId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_JOB_NOT_FOUND" });
      return;
    }
    const evidence = await getEnterpriseCustomerEvidence({ tenantId: visitor.tenant_id }, req.params.jobId);
    if (!evidence) {
      json(res, 409, {
        state: "CUSTOMER_EVIDENCE_NOT_RELEASED",
        required: ["PERSISTED_SOURCE_ARTIFACT", "INDEPENDENT_VERIFIER_ATTESTATION", "HUMAN_REVIEW_ACCEPTED", "ALL_21_STAGE_RECEIPTS_PASSED"],
        publicationAuthorized: false,
        releaseAuthorized: false,
      });
      return;
    }
    json(res, 200, evidence);
  } catch (error) {
    const conflict = error instanceof EnterpriseSolutionJobConflict;
    json(res, conflict ? 409 : 503, {
      state: conflict ? "CUSTOMER_EVIDENCE_NOT_RELEASED" : "CUSTOMER_EVIDENCE_READ_NOT_CONFIRMED",
      reason: error instanceof Error ? error.message : "unknown",
      publicationAuthorized: false,
      releaseAuthorized: false,
    });
  }
});

router.post("/kinetic/guest-preview/workspace-sessions/:sessionId/jobs/:jobId/independent-assessment", async (req, res) => {
  try {
    const { visitor } = await guestVisitor(req);
    if (!isUuid(req.params.sessionId) || req.params.sessionId !== visitor.id || !isUuid(req.params.jobId)) {
      json(res, 404, { state: "GUEST_WORKSPACE_JOB_NOT_FOUND", releaseAuthorization: "BLOCKED" });
      return;
    }
    const principal = guestPrincipal(visitor);
    const job = await getEnterpriseSolutionJob({ tenantId: visitor.tenant_id }, req.params.jobId);
    if (!job || !mayRequestIndependentAssessment("CUSTOMER", principal.userId, String(job.created_by ?? ""))) {
      json(res, 403, { state: "CUSTOMER_JOB_OWNERSHIP_REQUIRED", releaseAuthorization: "BLOCKED" });
      return;
    }
    const verifierResult = await requestIndependentIntegrityAssessment({
      ...principal,
      role: "CUSTOMER",
    }, req.params.jobId);
    const persistence = await recordEnterpriseIntegrityAssessment({
      tenantId: principal.tenantId,
      jobId: req.params.jobId,
      assessment: verifierResult.assessment as Parameters<typeof recordEnterpriseIntegrityAssessment>[0]["assessment"],
    });
    let signedVerification: Record<string, unknown> = {
      status: "NOT_ISSUED",
      reason: verifierResult.signingStatus,
    };
    if (verifierResult.signedAttestationToken) {
      const verified = await verifyEnterpriseVerifierAttestation(
        verifierResult.signedAttestationToken,
        await enterpriseVerifierTrust(),
      );
      const signedRecord = await recordEnterpriseVerifierAttestation(verified);
      signedVerification = { status: "PERSISTED", id: signedRecord.id, verdict: signedRecord.verdict };
    }
    json(res, 200, {
      state: "INDEPENDENT_INTEGRITY_ASSESSMENT_COMPLETE",
      assessment: verifierResult.assessment,
      persistence: { status: "PERSISTED", id: persistence.id },
      signedVerification,
      factualVerification: "UNVERIFIED",
      releaseAuthorization: "BLOCKED",
      productionSignature: signedVerification.status === "PERSISTED" ? "INTEGRITY_ATTESTATION_ISSUED" : "NOT_ISSUED",
    });
  } catch (error) {
    const conflict = error instanceof EnterpriseSolutionJobConflict;
    json(res, conflict ? 409 : 503, {
      state: conflict ? "INDEPENDENT_ASSESSMENT_INPUT_INCOMPLETE" : "INDEPENDENT_ASSESSMENT_BLOCKED",
      reason: error instanceof Error ? error.message : "INDEPENDENT_ASSESSMENT_NOT_CONFIRMED",
      releaseAuthorization: "BLOCKED",
    });
  }
});

router.post("/kinetic/guest-preview/identity", async (req, res) => {
  try {
    const { token, visitor } = await guestVisitor(req);
    const base = required("SOLVEX_GUEST_DATA_API_URL").replace(/\/$/, "");
    const verifyResponse = await fetch(
      `${base}/guest_visitors?select=id,tenant_id,expires_at&limit=1`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          "accept-profile": "solvex_guest_api",
        },
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      },
    );
    const verifyBody = await verifyResponse.json().catch(() => null);
    if (!verifyResponse.ok) {
      json(res, 503, {
        state: verifyResponse.status === 404 ? "GUEST_VISITOR_READBACK_ENDPOINT_NOT_FOUND" :
          verifyResponse.status === 402 ? "GUEST_IDENTITY_QUOTA_EXCEEDED" : "GUEST_VISITOR_READBACK_FAILED",
        releaseAuthorized: false,
      });
      return;
    }
    const ownRows = Array.isArray(verifyBody) ? verifyBody as GuestVisitor[] : [];
    if (!ownRows.some((row) => row.id === visitor.id && row.tenant_id === visitor.tenant_id)) {
      json(res, 403, { state: "GUEST_VISITOR_RLS_READBACK_FAILED", releaseAuthorized: false });
      return;
    }
    json(res, 200, { visitor });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "GUEST_IDENTITY_REQUIRED") {
      json(res, 401, { state: "GUEST_IDENTITY_REQUIRED", releaseAuthorized: false });
      return;
    }
    const upstream404 = message.includes("GUEST_IDENTITY_REJECTED_HTTP_404");
    const upstream402 = message.includes("GUEST_IDENTITY_REJECTED_HTTP_402");
    json(res, 503, {
      state: upstream404 ? "GUEST_IDENTITY_ENDPOINT_NOT_FOUND" :
        upstream402 ? "GUEST_IDENTITY_QUOTA_EXCEEDED" : "GUEST_IDENTITY_REGISTRATION_FAILED",
      releaseAuthorized: false,
    });
  }
});

router.post("/kinetic/guest-preview/sessions", async (req, res) => {
  if (process.env.SOLVEX_GUEST_EXECUTION_ENABLED !== "true") {
    json(res, 503, { state: "GUEST_PREVIEW_DISABLED", executionEnabled: false, releaseAuthorized: false });
    return;
  }
  const productRequest = req.body && typeof req.body === "object" && !Array.isArray(req.body) &&
    Object.keys(req.body).sort().join(",") === "productId" && isUuid(req.body.productId);
  const grantRequest = req.body && typeof req.body === "object" && !Array.isArray(req.body) &&
    Object.keys(req.body).sort().join(",") === "grantToken" && typeof req.body.grantToken === "string";
  if (!productRequest && !grantRequest) {
    json(res, 400, { state: "INVALID_GUEST_SESSION_REQUEST", releaseAuthorized: false });
    return;
  }
  let grantClaims: ReturnType<typeof parseGuestTestGrantToken> | null = null;
  if (grantRequest) {
    try { grantClaims = parseGuestTestGrantToken(req.body.grantToken); }
    catch {
      json(res, 400, { state: "INVALID_CUSTOMER_GUEST_TEST_GRANT", releaseAuthorized: false });
      return;
    }
  }
  try {
    const { visitor } = await guestVisitor(req);
    const sql = await enterpriseSql();
    const binding = grantClaims
      ? await approvedCustomerGrant(sql, grantClaims.claims, grantClaims.tokenHash)
      : await approvedCatalogBinding(sql, req.body.productId);
    const supportedArtifact = grantClaims
      ? binding?.artifact_format === "node-esm-default-function-v1" &&
        binding.runtime_policy_sha256 === required("SOLVEX_GUEST_SANDBOX_POLICY_SHA256")
      : binding?.artifact_format === "quickjs-function-body-v1" &&
        binding.runtime_policy_sha256 === QUICKJS_POLICY_SHA256;
    if (!binding || !supportedArtifact ||
        !/^[a-f0-9]{64}$/.test(binding.artifact_sha256) ||
        !Number.isInteger(Number(binding.max_guest_runs)) ||
        Number(binding.max_guest_runs) < 1 || Number(binding.max_guest_runs) > 20) {
      json(res, 404, { state: "GUEST_PRODUCT_NOT_APPROVED_FOR_TESTING", releaseAuthorized: false });
      return;
    }
    const sessionId = randomUUID();
    const grantExpiry = grantClaims ? Date.parse(grantClaims.claims.expiresAt) : Number.POSITIVE_INFINITY;
    const expiry = new Date(Math.min(Date.now() + 15 * 60 * 1000, Date.parse(visitor.expires_at), grantExpiry));
    const tokenHash = sha256(`${visitor.id}:${sessionId}:${binding.product_id}`);
    const rows = grantClaims && binding.grant_id && binding.solution_job_id
      ? await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)`, sql`
          WITH tenant_context AS MATERIALIZED (
            SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)
          ),
          inserted AS (
            INSERT INTO solvex_enterprise.guest_test_sessions
              (id, tenant_id, product_id, artifact_sha256, token_hash, status,
               expires_at, max_runs, runs_used, grant_id, solution_job_id, candidate_id,
               source_tenant_id, artifact_object_key, storage_profile,
               artifact_format, runtime_policy_sha256, grant_token_sha256)
            SELECT ${sessionId}::uuid, ${visitor.tenant_id}, ${binding.product_id},
                   ${binding.artifact_sha256}, ${tokenHash}, 'active',
                   ${expiry.toISOString()}::timestamptz, ${Number(binding.max_guest_runs)}, 0,
                   ${binding.grant_id}::uuid, ${binding.solution_job_id}::uuid, ${binding.candidate_id}::uuid,
                   ${binding.source_tenant_id}, ${binding.artifact_object_key},
                   ${binding.storage_profile}, ${binding.artifact_format},
                   ${binding.runtime_policy_sha256}, ${binding.grant_token_sha256}
              FROM tenant_context
            RETURNING id, expires_at, max_runs
          )
          SELECT id, expires_at, max_runs FROM inserted
        `)
      : await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)`, sql`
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
        `);
    const sessionRows = rows as unknown as Record<string, unknown>[];
    if (sessionRows.length !== 1) throw new Error("GUEST_SESSION_NOT_CREATED");
    json(res, 201, {
      state: "GUEST_TEST_SESSION_CREATED",
      sessionId: String(sessionRows[0].id),
      productId: binding.product_id,
      jobId: binding.solution_job_id ?? null,
      grantId: binding.grant_id ?? null,
      expiresAt: new Date(String(sessionRows[0].expires_at)).toISOString(),
      maxRuns: Number(sessionRows[0].max_runs),
      executionEnabled: true,
      trialStage: binding.grant_id ? 4 : undefined,
      independentVerification: "NOT_PERFORMED",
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

  const runId = randomUUID();
  let binding: CatalogBinding | null = null;
  let runnerReceiptEvidence: ReturnType<typeof validateGuestRunnerReceiptEvidence> | null = null;
  try {
    const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)`, sql`
      WITH tenant_context AS MATERIALIZED (
        SELECT set_config('app.tenant_id', ${visitor.tenant_id}, true)
      ),
      candidate AS MATERIALIZED (
        SELECT s.id AS session_id, s.tenant_id, s.product_id, s.artifact_sha256,
               COALESCE(s.source_tenant_id, c.source_tenant_id) AS source_tenant_id,
               COALESCE(s.artifact_object_key, c.artifact_object_key) AS artifact_object_key,
               COALESCE(s.artifact_format, c.artifact_format) AS artifact_format,
               COALESCE(s.runtime_policy_sha256, c.runtime_policy_sha256) AS runtime_policy_sha256,
               COALESCE(s.max_runs, c.max_guest_runs) AS max_guest_runs,
               s.grant_id, s.solution_job_id, s.candidate_id, s.grant_token_sha256,
               s.storage_profile
          FROM solvex_enterprise.guest_test_sessions s
          LEFT JOIN solvex_enterprise.guest_test_catalog_bindings c
            ON s.grant_id IS NULL
           AND c.product_id::text = s.product_id
           AND c.artifact_sha256 = s.artifact_sha256
          LEFT JOIN storefront.products p
            ON s.grant_id IS NULL AND p.id::text = s.product_id
          CROSS JOIN tenant_context
         WHERE s.id = ${sessionId}::uuid
           AND s.tenant_id = ${visitor.tenant_id}
           AND s.status = 'active'
           AND s.expires_at > NOW()
           AND s.runs_used < s.max_runs
           AND (
             s.grant_id IS NOT NULL
             OR (c.approval_status = 'approved' AND c.revoked_at IS NULL AND p.is_active = TRUE)
           )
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
             c.artifact_format, c.runtime_policy_sha256, c.grant_id,
             c.solution_job_id, c.candidate_id, c.grant_token_sha256, c.storage_profile
        FROM inserted i
        JOIN candidate c ON c.session_id = i.session_id
    `);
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
      grant_id: row.grant_id ? String(row.grant_id) : undefined,
      solution_job_id: row.solution_job_id ? String(row.solution_job_id) : undefined,
      candidate_id: row.candidate_id ? String(row.candidate_id) : undefined,
      grant_token_sha256: row.grant_token_sha256 ? String(row.grant_token_sha256) : undefined,
      storage_profile: row.storage_profile ? String(row.storage_profile) : undefined,
    };

    if (binding.grant_id && binding.solution_job_id && binding.grant_token_sha256) {
      const reserved = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${binding.source_tenant_id}, true)`, sql`
        WITH tenant_context AS MATERIALIZED (
          SELECT set_config('app.tenant_id', ${binding.source_tenant_id}, true)
        ),
        updated AS (
          UPDATE solvex_enterprise.guest_test_grants g
             SET runs_used = g.runs_used + 1,
                 status = CASE WHEN g.runs_used + 1 >= g.max_runs THEN 'consumed' ELSE 'active' END
            FROM tenant_context
           WHERE g.tenant_id = tenant_context.tenant_id
             AND g.id = ${binding.grant_id}::uuid
             AND g.solution_job_id = ${binding.solution_job_id}::uuid
             AND g.token_sha256 = ${binding.grant_token_sha256}
             AND g.artifact_sha256 = ${binding.artifact_sha256}
             AND g.status = 'active' AND g.revoked_at IS NULL
             AND g.expires_at > NOW() AND g.runs_used < g.max_runs
             AND g.candidate_id = ${binding.candidate_id}::uuid
             AND EXISTS (
               SELECT 1
                 FROM solvex_enterprise.solution_jobs j
                 JOIN solvex_enterprise.solution_job_jit_candidates c
                   ON c.tenant_id = j.tenant_id AND c.solution_job_id = j.id
                WHERE j.tenant_id = g.tenant_id AND j.id = g.solution_job_id
                  AND j.status = 'REVIEW_REQUIRED'
                  AND j.source_sha256 = c.source_sha256
                  AND c.id = g.candidate_id
                  AND c.candidate_sha256 = g.artifact_sha256
             )
          RETURNING g.id
        )
        SELECT id FROM updated
      `);
      if (reserved.length !== 1) throw new Error("CUSTOMER_GUEST_TEST_GRANT_REVOKED_OR_EXHAUSTED");
    }

    const store = createS3EnterpriseArtifactStore("SOLVEX_ENTERPRISE_ARTIFACT");
    const artifactBytes = await store.get({
      tenantId: binding.source_tenant_id,
      objectKey: binding.artifact_object_key,
      expectedSha256: binding.artifact_sha256,
    });
    if (artifactBytes.length < 1 || artifactBytes.length > MAX_GUEST_ARTIFACT_BYTES) {
      throw new Error("GUEST_ARTIFACT_SIZE_REJECTED");
    }
    let runnerReceipt: Record<string, unknown> = {};
    if (binding.grant_id) {
      // Customer grants currently carry Node ESM artifacts. Keep those on the
      // separately verified container runner; never reinterpret Node code as QuickJS.
      let runnerBase: URL;
      try {
        runnerBase = parseGuestRunnerUrl(required("SOLVEX_GUEST_RUNNER_URL"));
        const healthResponse = await fetch(new URL("/healthz", runnerBase), {
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(12_000),
        });
        const health = await healthResponse.json().catch(() => null) as Record<string, unknown> | null;
        if (!isGuestRunnerExecutionVerified(healthResponse.status, health)) {
          throw new Error("GUEST_RUNNER_NOT_EXECUTION_VERIFIED");
        }
      } catch {
        throw new Error("GUEST_RUNNER_NOT_EXECUTION_VERIFIED");
      }
      const receiptHmacKey = randomBytes(32).toString("base64url");
      const dispatch = createGuestRunnerDispatchToken({
        tenantId: visitor.tenant_id,
        sessionId,
        runId,
        productId: binding.product_id,
        sourceTenantId: binding.source_tenant_id,
        artifactSha256: binding.artifact_sha256,
        artifactObjectKey: binding.artifact_object_key,
        inputFingerprintKeySha256: sha256(receiptHmacKey),
      });
      // Persist the dispatch request first. A separate always-on MMTI worker
      // transports it to the isolated guest runner; this API retains all receipt checks.
      const queue = await NeonMmtiTrackQueue.fromEnvironment();
      await queue.enqueue({
        tenantId: visitor.tenant_id,
        track: "CUSTOMER_EXECUTION",
        jobKey: runId,
        payload: { runtime: "DOCKER", dispatch: dispatch.token, testInput: guestInput, receiptHmacKey },
        maxAttempts: 4,
      });
      const deadline = Date.now() + 50_000;
      let runnerHttpStatus = 0;
      let received = false;
      while (Date.now() < deadline) {
        const queued = await queue.get({ tenantId: visitor.tenant_id, track: "CUSTOMER_EXECUTION", jobKey: runId });
        if (queued?.status === "SUCCEEDED" && queued.result) {
          runnerHttpStatus = Number(queued.result.httpStatus ?? 0);
          runnerReceipt = queued.result.receipt as Record<string, unknown>;
          received = Boolean(runnerReceipt && typeof runnerReceipt === "object" && !Array.isArray(runnerReceipt));
          break;
        }
        if (queued?.status === "FAILED" || queued?.status === "CANCELLED") {
          throw new Error("GUEST_MMTI_DISPATCH_" + queued.status);
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (!received || (runnerHttpStatus !== 200 && runnerHttpStatus !== 422) ||
          runnerReceipt.tenantId !== visitor.tenant_id || runnerReceipt.sessionId !== sessionId ||
          runnerReceipt.runId !== runId || runnerReceipt.productId !== binding.product_id ||
          runnerReceipt.artifactSha256 !== binding.artifact_sha256 ||
          runnerReceipt.sandboxPolicySha256 !== binding.runtime_policy_sha256 ||
          runnerReceipt.independentVerification !== "NOT_PERFORMED" ||
          runnerReceipt.releaseAuthorized !== false || runnerReceipt.marketplaceAuthorized !== false ||
          runnerReceipt.paymentsEnabled !== false) {
        throw new Error("GUEST_RUNTIME_RESULT_NOT_CONFIRMED");
      }
      runnerReceiptEvidence = validateGuestRunnerReceiptEvidence(runnerReceipt, guestInput, {
        sandboxImage: required("SOLVEX_GUEST_SANDBOX_IMAGE"),
        artifactSha256: binding.artifact_sha256,
        sandboxPolicySha256: binding.runtime_policy_sha256,
        fingerprintKey: receiptHmacKey,
      });
    } else {
      if (binding.artifact_format !== "quickjs-function-body-v1" ||
          binding.runtime_policy_sha256 !== QUICKJS_POLICY_SHA256) {
        throw new Error("GUEST_ARTIFACT_RUNTIME_POLICY_MISMATCH");
      }
      // The queue-backed runtime is opt-in until its worker is deployed and
      // its read-only artifact credentials are installed in the target environment.
      if (process.env.SOLVEX_MMTI_QUICKJS_RUNTIME_ENABLED === "true") {
        if (Buffer.byteLength(JSON.stringify(guestInput), "utf8") > 48 * 1024) {
        throw new Error("GUEST_TEST_INPUT_EXCEEDS_MMTI_RUNTIME_LIMIT");
      }
      const queue = await NeonMmtiTrackQueue.fromEnvironment();
      await queue.enqueue({
        tenantId: visitor.tenant_id,
        track: "CUSTOMER_EXECUTION",
        jobKey: runId,
        payload: {
          runtime: "QUICKJS_WASM",
          sessionId, runId, productId: binding.product_id,
          sourceTenantId: binding.source_tenant_id,
          artifactObjectKey: binding.artifact_object_key,
          artifactSha256: binding.artifact_sha256,
          artifactFormat: binding.artifact_format,
          runtimePolicySha256: binding.runtime_policy_sha256,
          testInput: guestInput,
        },
        maxAttempts: 4,
      });
      const deadline = Date.now() + 50_000;
      let received = false;
      let runtimeHttpStatus = 0;
      while (Date.now() < deadline) {
        const queued = await queue.get({ tenantId: visitor.tenant_id, track: "CUSTOMER_EXECUTION", jobKey: runId });
        if (queued?.status === "SUCCEEDED" && queued.result) {
          runtimeHttpStatus = Number(queued.result.httpStatus ?? 0);
          const candidate = queued.result.receipt;
          if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
            runnerReceipt = candidate as Record<string, unknown>;
            received = true;
          }
          break;
        }
        if (queued?.status === "FAILED" || queued?.status === "CANCELLED") {
          throw new Error("GUEST_MMTI_QUICKJS_" + queued.status);
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (!received || (runtimeHttpStatus !== 200 && runtimeHttpStatus !== 422)) {
        throw new Error("GUEST_MMTI_QUICKJS_RESULT_NOT_CONFIRMED");
      }
      } else {
        // Preserve the current in-process path until the MMTI worker is explicitly enabled.
        const source = new TextDecoder("utf-8", { fatal: true }).decode(artifactBytes);
        const execution = await executeQuickJsGuestArtifact(source, guestInput, {
          timeoutMs: 1500, memoryBytes: 32 * 1024 * 1024,
          stackBytes: 256 * 1024, maxResultBytes: 32 * 1024,
        });
        runnerReceipt = {
          tenantId: visitor.tenant_id, sessionId, runId, productId: binding.product_id,
          artifactSha256: binding.artifact_sha256, sandboxPolicySha256: binding.runtime_policy_sha256,
          runner: execution.runtime, passed: execution.passed, exitCode: execution.passed ? 0 : 1,
          timedOut: Boolean(execution.error?.includes("deadline") || execution.error?.includes("interrupted")),
          oomKilled: false, output: execution.passed ? JSON.stringify(execution.result ?? null) : "",
          error: execution.error ?? null, independentVerification: "NOT_PERFORMED",
          releaseAuthorized: false, marketplaceAuthorized: false, paymentsEnabled: false,
        };
      }
    }
    if (runnerReceipt.tenantId !== visitor.tenant_id || runnerReceipt.sessionId !== sessionId ||
        runnerReceipt.runId !== runId || runnerReceipt.productId !== binding.product_id ||
        runnerReceipt.artifactSha256 !== binding.artifact_sha256 ||
        runnerReceipt.sandboxPolicySha256 !== binding.runtime_policy_sha256 ||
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
      solutionJobId: binding.solution_job_id ?? null,
      grantId: binding.grant_id ?? null,
      candidateId: binding.candidate_id ?? null,
      trialStage: binding.grant_id ? 4 : null,
      artifactSha256: binding.artifact_sha256,
      runtimePolicySha256: binding.runtime_policy_sha256,
      status: runnerReceipt.passed === true ? "SUCCEEDED" : "FAILED",
      passed: runnerReceipt.passed === true,
      verificationStatus: "AWAITING_VERIFICATION",
      ...(runnerReceiptEvidence ? {
        sourceSha256: runnerReceiptEvidence.sourceSha256,
        sandboxImage: runnerReceiptEvidence.sandboxImage,
        sandboxPolicySha256: runnerReceiptEvidence.sandboxPolicySha256,
        executionDurationMs: runnerReceiptEvidence.executionDurationMs,
        testInputEvidence: runnerReceiptEvidence.testInputEvidence,
      } : {}),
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
    const persistedReceipt = redactGuestReceiptForStorage(receipt);
    await persistRunReceipt(
      sql,
      visitor.tenant_id,
      runId,
      persistedReceipt,
      receipt.passed ? "succeeded" : "failed",
    );
    await persistCustomerTestReceipt(
      sql,
      binding,
      sessionId,
      runId,
      persistedReceipt,
      receipt.passed ? "SUCCEEDED" : "FAILED",
    );
    let independentVerification: Record<string, unknown> = {
      state: "NOT_TRIGGERED",
      attestation: "NOT_ISSUED",
      release_authorized: false,
      marketplace_authorized: false,
    };
    if (receipt.passed === true && binding.solution_job_id && binding.source_tenant_id) {
      try {
        const assessment = await requestIndependentIntegrityAssessment(
          { tenantId: binding.source_tenant_id },
          binding.solution_job_id,
        );
        const assessmentRecord = await recordEnterpriseIntegrityAssessment({
          tenantId: binding.source_tenant_id,
          jobId: binding.solution_job_id,
          assessment: assessment.assessment as Parameters<typeof recordEnterpriseIntegrityAssessment>[0]["assessment"],
        });
        let signed: Record<string, unknown> = { status: "NOT_ISSUED", reason: assessment.signingStatus };
        if (assessment.signedAttestationToken) {
          const verified = await verifyEnterpriseVerifierAttestation(
            assessment.signedAttestationToken,
            await enterpriseVerifierTrust(),
          );
          const persisted = await recordEnterpriseVerifierAttestation(verified);
          signed = { status: "PERSISTED", id: persisted.id, verdict: persisted.verdict };
        }
        independentVerification = {
          state: "ASSESSMENT_COMPLETE",
          assessment_id: assessmentRecord.id,
          attestation: signed,
          factual_verdict: "UNVERIFIED",
          release_authorized: false,
          marketplace_authorized: false,
        };
      } catch (verificationError) {
        independentVerification = {
          state: "PENDING_OR_BLOCKED",
          reason: verificationError instanceof Error ? verificationError.message : "INDEPENDENT_VERIFICATION_UNCONFIRMED",
          attestation: "NOT_ISSUED",
          release_authorized: false,
          marketplace_authorized: false,
        };
        console.error("[GUEST-PREVIEW] automatic independent verification blocked", {
          jobId: binding.solution_job_id,
          reason: verificationError instanceof Error ? verificationError.message : "unknown",
        });
      }
    }
    json(res, 200, {
      state: "GUEST_PREVIEW_COMPLETE",
      independentVerification,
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
    try {
      const persistedReceipt = redactGuestReceiptForStorage(receipt);
      await persistRunReceipt(sql, visitor.tenant_id, runId, persistedReceipt, "blocked");
      await persistCustomerTestReceipt(sql, binding ?? {} as CatalogBinding, sessionId, runId, persistedReceipt, "BLOCKED");
    } catch { /* fail closed; no success response */ }
    json(res, 503, { state: "GUEST_PREVIEW_FAILED", receipt, releaseAuthorized: false });
  }
});

export default router;

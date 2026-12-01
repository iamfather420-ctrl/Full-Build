import { Router, type Request } from "express";
import { hasVerifiedTenantSession } from "../readiness/authorization";
import { projectEnterpriseCustomerEvidence } from "./customer-evidence";
import { createEnterpriseProblem, EnterprisePersistenceUnavailable, listEnterpriseProblems, probeEnterpriseDatabase, validateEnterpriseProblem } from "./persistence";
import {
  createEnterpriseSolutionJob,
  EnterpriseSolutionJobConflict,
  EnterpriseSolutionJobUnavailable,
  getEnterpriseSolutionJob,
  isEnterpriseSolutionReviewer,
  reviewEnterpriseProblem,
  reviewEnterpriseSolutionJob,
  validateEnterpriseReview,
  validateEnterpriseSolutionReview,
} from "./solution-jobs";
import { authorizeEnterpriseWorker, dispatchEnterpriseSolutionJob, enterpriseWorkerConfigured, workerAuthorityBodyRejected } from "./worker";

const RESOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TENANT_ID = /^[\w.:-]{1,128}$/;

export interface EnterprisePrincipal {
  userId: string;
  tenantId: string;
  role: string;
}

/**
 * Resolve a business principal only from the server-verified OIDC session.
 * Never accepts tenant identity, role, or user identity from request bodies,
 * query parameters, or caller-supplied headers.
 */
export function resolveEnterprisePrincipal(req: Request): EnterprisePrincipal | null {
  const userId = req.user?.id;
  const claims = req.tenantClaims;
  const tenantId = typeof claims?.tenant_id === "string" ? claims.tenant_id : "";
  const role = typeof claims?.role === "string" ? claims.role : "";

  if (!hasVerifiedTenantSession({
    authenticated: req.isAuthenticated?.() === true,
    userId,
    tenantUserId: claims?.user_id,
  })) return null;

  if (!tenantId || !role) return null;
  return { userId: userId!, tenantId, role };
}

export const enterpriseRouter = Router();

enterpriseRouter.get("/readyz", async (_req, res) => {
  const probe = await probeEnterpriseDatabase();
  res.setHeader("Cache-Control", "no-store");
  res.status(probe.ready ? 200 : 503).json({
    status: probe.ready ? "ready" : "not_ready",
    reason: probe.reason,
    database: { connected: probe.ready },
    worker: { configured: enterpriseWorkerConfigured() },
    publication: "NOT_AUTHORIZED",
    payments_enabled: false,
  });
});

/**
 * This endpoint proves only that the request crossed the shared OIDC and
 * active-membership boundary. A queued solution job is not a worker execution,
 * verified solution, marketplace authorization, or deployment permission.
 */
enterpriseRouter.get("/session", (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  if (!principal) {
    res.status(401).json({
      state: "AUTHORIZATION_REQUIRED",
      message: "A verified OIDC session and active tenant membership are required.",
    });
    return;
  }
  res.status(200).json({
    state: "AUTHENTICATED_TENANT_BOUNDARY_ACTIVE",
    user_id: principal.userId,
    tenant_id: principal.tenantId,
    role: principal.role,
    capabilities: {
      problem_intake: "IMPLEMENTED_FAIL_CLOSED_REQUIRES_ENTERPRISE_DATABASE_CREDENTIAL_AND_MIGRATION",
      solution_job_queue: "IMPLEMENTED_HUMAN_REVIEW_REQUIRED",
      worker_dispatch: enterpriseWorkerConfigured() ? "CONNECTED_FAIL_CLOSED" : "NOT_CONFIGURED",
      solution_generation: "TENANT_SCOPED_ANALYSIS_EXTERNAL_GATES_BLOCK",
      marketplace_orders: "NOT_CONNECTED",
      publication: "NOT_AUTHORIZED",
    },
  });
});

enterpriseRouter.post("/problems", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  try {
    const input = validateEnterpriseProblem(req.body);
    const problem = await createEnterpriseProblem(
      { tenantId: principal.tenantId, userId: principal.userId },
      input,
    );
    res.status(201).json({
      state: "PERSISTED_PENDING_REVIEW",
      problem,
      next_step: "HUMAN_REVIEW_REQUIRED",
      solution_generation: "NOT_STARTED",
    });
  } catch (error) {
    if (error instanceof TypeError) {
      res.status(400).json({ state: "INVALID_SUBMISSION", message: error.message });
      return;
    }
    if (error instanceof EnterprisePersistenceUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SUBMISSION_NOT_CONFIRMED" });
  }
});

enterpriseRouter.get("/problems", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  try {
    const limit = Number(req.query.limit ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      res.status(400).json({ state: "INVALID_LIMIT", allowed: "1..100" });
      return;
    }
    const problems = await listEnterpriseProblems({ tenantId: principal.tenantId }, limit);
    res.status(200).json({ state: "TENANT_SCOPED_READ", count: problems.length, problems });
  } catch (error) {
    if (error instanceof EnterprisePersistenceUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "READ_NOT_CONFIRMED" });
  }
});

/** Human review is a separate, explicit authorization step; intake never auto-queues work. */
enterpriseRouter.post("/problems/:problemId/review", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "HUMAN_REVIEW_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  try {
    const review = validateEnterpriseReview(req.body);
    const result = await reviewEnterpriseProblem(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.problemId,
      review,
    );
    res.status(200).json({
      state: "HUMAN_REVIEW_RECORDED",
      review: result,
      solution_job: review.decision === "ACCEPT_FOR_ANALYSIS" ? "ELIGIBLE_FOR_EXPLICIT_QUEUE_CREATION" : "NOT_AUTHORIZED",
    });
  } catch (error) {
    if (error instanceof TypeError) {
      res.status(400).json({ state: "INVALID_REVIEW", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "REVIEW_CONFLICT", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "REVIEW_NOT_CONFIRMED" });
  }
});

/** Queue creation is a second explicit action and requires a persisted ACCEPT_FOR_ANALYSIS review. */
enterpriseRouter.post("/problems/:problemId/solution-jobs", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "SOLUTION_JOB_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  try {
    const job = await createEnterpriseSolutionJob(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.problemId,
    );
    res.status(201).json({
      state: "SOLUTION_JOB_QUEUED",
      job,
      pipeline_stages_initialized: job.initialized_stages,
      worker_dispatch: enterpriseWorkerConfigured() ? "CONNECTED_FAIL_CLOSED" : "NOT_CONFIGURED",
      next_step: "SEPARATELY_AUTHENTICATED_TENANT_ISOLATED_WORKER_REQUIRED",
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_JOB_NOT_CREATED", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_NOT_CONFIRMED" });
  }
});

/** Final human decision is allowed only after all 21 stages passed; it grants no publish/deploy authority. */
enterpriseRouter.post("/solution-jobs/:jobId/review", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "SOLUTION_REVIEW_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const review = validateEnterpriseSolutionReview(req.body);
    const result = await reviewEnterpriseSolutionJob(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.jobId,
      review,
    );
    res.status(200).json({
      state: "FINAL_HUMAN_REVIEW_RECORDED",
      review: result,
      downstream_authority: "NOT_GRANTED",
      marketplace_publication: "NOT_AUTHORIZED",
      deployment: "NOT_AUTHORIZED",
    });
  } catch (error) {
    if (error instanceof TypeError) {
      res.status(400).json({ state: "INVALID_SOLUTION_REVIEW", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_REVIEW_CONFLICT", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SOLUTION_REVIEW_NOT_CONFIRMED" });
  }
});

enterpriseRouter.get("/solution-jobs/:jobId", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const job = await getEnterpriseSolutionJob({ tenantId: principal.tenantId }, req.params.jobId);
    if (!job) {
      res.status(404).json({ state: "SOLUTION_JOB_NOT_FOUND" });
      return;
    }
    res.status(200).json({
      state: "TENANT_SCOPED_SOLUTION_JOB",
      job,
      worker_dispatch: enterpriseWorkerConfigured() ? "CONNECTED_FAIL_CLOSED" : "NOT_CONFIGURED",
      publication_authorization: "NOT_GRANTED",
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_READ_NOT_CONFIRMED" });
  }
});

enterpriseRouter.get("/solution-jobs/:jobId/evidence", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const job = await getEnterpriseSolutionJob({ tenantId: principal.tenantId }, req.params.jobId);
    if (!job) {
      res.status(404).json({ state: "SOLUTION_JOB_NOT_FOUND" });
      return;
    }
    res.status(200).json({
      state: "CUSTOMER_EVIDENCE",
      evidence: projectEnterpriseCustomerEvidence(job),
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "EVIDENCE_NOT_CONFIRMED" });
  }
});

/**
 * Worker entry. The shared secret is checked before the tenant selector or
 * job id is used. Tenant comes from the worker header and is enforced by RLS;
 * the body cannot supply a tenant, role, or image digest.
 */
enterpriseRouter.post("/internal/solution-jobs/:jobId/run", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!authorizeEnterpriseWorker(req.get("x-enterprise-worker-key"))) {
    res.status(401).json({ state: "WORKER_AUTHENTICATION_REQUIRED" });
    return;
  }
  if (!enterpriseWorkerConfigured()) {
    res.status(503).json({ state: "WORKER_NOT_CONFIGURED" });
    return;
  }
  if (workerAuthorityBodyRejected(req.body)) {
    res.status(400).json({ state: "WORKER_AUTHORITY_REJECTED" });
    return;
  }
  const tenantId = req.get("x-enterprise-tenant-id") ?? "";
  if (!TENANT_ID.test(tenantId) || !RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_WORKER_TARGET" });
    return;
  }
  try {
    const result = await dispatchEnterpriseSolutionJob(tenantId, req.params.jobId);
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_JOB_NOT_RUN", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_NOT_SCORED" });
  }
});

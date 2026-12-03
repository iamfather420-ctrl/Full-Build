import { Router, type Request } from "express";
import { hasVerifiedTenantSession } from "../readiness/authorization.js";
import { projectEnterpriseCustomerEvidence } from "./customer-evidence.js";
import { createEnterpriseProblem, EnterprisePersistenceUnavailable, listEnterpriseProblems, probeEnterpriseDatabase, validateEnterpriseProblem } from "./persistence.js";
import {
  createEnterpriseSolutionJob,
  createEnterpriseSolutionProposal,
  getEnterpriseSolutionProposal,
  EnterpriseSolutionJobConflict,
  EnterpriseSolutionJobUnavailable,
  getEnterpriseSolutionJob,
  getEnterpriseSolutionJobForProblem,
  getEnterpriseCustomerEvidence,
  isEnterpriseSolutionReviewer,
  reviewEnterpriseProblem,
  reviewEnterpriseSolutionJob,
  validateEnterpriseReview,
  validateEnterpriseSolutionReview,
} from "./solution-jobs.js";
import { dispatchEnterpriseSolutionJobRemote, enterpriseWorkerRemoteConfigured, workerAuthorityBodyRejected, EnterpriseRemoteWorkerDispatchError } from "./worker.js";

const RESOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    worker: { configured: enterpriseWorkerRemoteConfigured() },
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
      worker_dispatch: enterpriseWorkerRemoteConfigured() ? "CONFIGURED_FAIL_CLOSED" : "NOT_CONFIGURED",
      solution_generation: "TENANT_SCOPED_TETHER_BUBBLE_DRAFT_AFTER_HUMAN_REVIEW",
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

/** Read an existing job for a tenant problem without creating or authorizing one. */
enterpriseRouter.get("/problems/:problemId/solution-job", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  try {
    const job = await getEnterpriseSolutionJobForProblem(
      { tenantId: principal.tenantId },
      req.params.problemId,
    );
    res.status(200).json({
      state: job ? "TENANT_SCOPED_SOLUTION_JOB" : "NO_SOLUTION_JOB",
      job,
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED" });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_READ_NOT_CONFIRMED" });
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
      worker_dispatch: enterpriseWorkerRemoteConfigured() ? "CONFIGURED_FAIL_CLOSED" : "NOT_CONFIGURED",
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

/** Customer-safe evidence is withheld until source artifact, independent verifier, and human review gates pass. */
enterpriseRouter.get("/solution-jobs/:jobId/customer-evidence", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const evidence = await getEnterpriseCustomerEvidence(
      { tenantId: principal.tenantId },
      req.params.jobId,
    );
    if (!evidence) {
      res.status(409).json({
        state: "CUSTOMER_EVIDENCE_NOT_RELEASED",
        required: [
          "PERSISTED_SOURCE_ARTIFACT",
          "INDEPENDENT_VERIFIER_ATTESTATION",
          "HUMAN_REVIEW_ACCEPTED",
          "ALL_21_STAGE_RECEIPTS_PASSED",
        ],
      });
      return;
    }
    res.status(200).json(evidence);
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED" });
      return;
    }
    res.status(503).json({ state: "CUSTOMER_EVIDENCE_READ_NOT_CONFIRMED" });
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
      worker_dispatch: enterpriseWorkerRemoteConfigured() ? "CONFIGURED_FAIL_CLOSED" : "NOT_CONFIGURED",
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

/** Generate a deterministic, tenant-scoped proposal draft after human review and queue creation. */
enterpriseRouter.post("/solution-jobs/:jobId/proposal", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "SOLUTION_PROPOSAL_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const result = await createEnterpriseSolutionProposal(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.jobId,
    );
    res.status(201).json({
      state: "SOLUTION_PROPOSAL_GENERATED",
      proposal: result.proposal,
      evidence_status: "HYPOTHESIS_ONLY",
      independent_verification: "NOT_PERFORMED",
      customer_release: "NOT_AUTHORIZED",
      publication_authorization: "NOT_GRANTED",
      payments_enabled: false,
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_PROPOSAL_NOT_AVAILABLE", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED" });
      return;
    }
    res.status(503).json({ state: "SOLUTION_PROPOSAL_NOT_CONFIRMED" });
  }
});

enterpriseRouter.get("/solution-jobs/:jobId/proposal", async (req, res) => {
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
    const proposal = await getEnterpriseSolutionProposal(
      { tenantId: principal.tenantId },
      req.params.jobId,
    );
    if (!proposal) {
      res.status(404).json({ state: "SOLUTION_PROPOSAL_NOT_FOUND" });
      return;
    }
    res.status(200).json({
      state: "TENANT_SCOPED_SOLUTION_PROPOSAL",
      proposal: proposal.proposal,
      evidence_status: proposal.evidence_status,
      independent_verification: "NOT_PERFORMED",
      customer_release: "NOT_AUTHORIZED",
      publication_authorization: "NOT_GRANTED",
      payments_enabled: false,
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED" });
      return;
    }
    res.status(503).json({ state: "SOLUTION_PROPOSAL_READ_NOT_CONFIRMED" });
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
    const released = await getEnterpriseCustomerEvidence({ tenantId: principal.tenantId }, req.params.jobId);
    if (!released) {
      res.status(409).json({
        state: "CUSTOMER_EVIDENCE_NOT_RELEASED",
        required: [
          "PERSISTED_SOURCE_ARTIFACT",
          "INDEPENDENT_VERIFIER_ATTESTATION",
          "HUMAN_REVIEW_ACCEPTED",
          "ALL_21_STAGE_RECEIPTS_PASSED",
        ],
      });
      return;
    }
    res.status(200).json({
      state: "CUSTOMER_EVIDENCE",
      evidence: projectEnterpriseCustomerEvidence({
        id: released.job_id,
        problem_id: released.job_id,
        status: "HUMAN_REVIEW_ACCEPTED",
        stages: released.stages.map(stage => ({
          stage_number: stage.stage_number,
          stage_name: stage.stage_name,
          status: stage.status,
          customer_evidence: stage.evidence,
        })),
      }),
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
 * Scoring entry. Authority comes from the signed one-time dispatch, not from
 * the request body or a tenant header. This route does not attest verification.
 */
enterpriseRouter.post("/internal/solution-jobs/:jobId/run", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (workerAuthorityBodyRejected(req.body)) {
    res.status(400).json({ state: "WORKER_AUTHORITY_REJECTED" });
    return;
  }
  const authorization = req.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token) {
    res.status(401).json({ state: "WORKER_AUTHENTICATION_REQUIRED" });
    return;
  }
  if (!enterpriseWorkerRemoteConfigured()) {
    res.status(503).json({ state: "WORKER_NOT_CONFIGURED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_WORKER_TARGET" });
    return;
  }
  try {
    const result = await dispatchEnterpriseSolutionJobRemote(token, req.params.jobId);
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof EnterpriseRemoteWorkerDispatchError) {
      const status = [401, 403, 409, 503].includes(error.status) ? error.status : 503;
      res.status(status).json({ state: error.state });
      return;
    }
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_JOB_NOT_RUN" });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "WORKER_DISPATCH_UNCONFIRMED" });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_NOT_SCORED" });
  }
});

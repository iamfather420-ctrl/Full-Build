import { createHash, randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";
import { assertVerifiedEnterpriseVerifierAttestation, type VerifiedEnterpriseVerifierAttestation } from "./verifier-boundary.js";
import { createS3EnterpriseArtifactStore, type EnterpriseArtifactContentType } from "./artifact-store.js";
import { persistEnterpriseJobArtifact, type EnterpriseArtifactMetadata } from "./artifact-persistence.js";
import type { EnterpriseWorkerReplayStore } from "./worker-boundary.js";
import { issueGuestTestGrantToken } from "./guest-test-grants.js";
import { probeGuestRunnerExecutionReadiness } from "./guest-runner-readiness.js";
import { ensureMarketplaceCandidateFromVerifiedJob } from "./marketplace-catalog.js";
import { advanceMarketplaceLifecycle } from "./marketplace-lifecycle.js";
import { getStage22ProductForJob } from "./stage22-persistence.js";
import {
  projectStage22ProductFields,
  STAGE22_PRODUCT_FIELDS_ABSENT,
  type Stage22ProductFields,
} from "./stage22-wiring.js";
import {
  attachEnterpriseProblemSupportingDocumentsToJob,
  loadEnterpriseProblemSupportingDocumentsForWorker,
} from "./problem-document-persistence.js";

export const ENTERPRISE_PIPELINE_STAGES = [
  "Ingestion & Syntax AST Normalization",
  "Paradox Domain & Claim Classification",
  "Invariant Specification Extraction",
  "Structural Contraction & Self-Reference Guard",
  "Boundary & Singularity Mapping",
  "Cleanroom Sandbox Isolation Setup",
  "Static Typing & Semantic Soundness Gate",
  "Memory Safety & Allocation Leak Boundary",
  "Non-Termination & Divergence Sentinel",
  "Well-Founded Inductive Ranking Inspection",
  "Z3 SMT Formal Theorem Verification",
  "Machine-Checked Proof Certificate Generation",
  "Deterministic Cleanroom Test Suite Execution",
  "First-Party Engine Evidence Receipt Verification (External Claim Truth Unverified)",
  "Bitrot & Replay Divergence Validation",
  "Defensible Pricing Formula v1.4 Execution",
  "Redacted Customer Evidence Generation",
  "Cryptographic SHA-256 Merkle Ledger Append",
  "Multi-Tenant Partition Key Verification",
  "Atomic Checkpoint & Reversibility Guarantee",
  "Enterprise Evidence Package Seal (No Marketplace Publication)",
] as const;

export type EnterpriseReviewDecision = "ACCEPT_FOR_ANALYSIS" | "RETURN_FOR_REVISION" | "CLOSE";
export type EnterpriseSolutionReviewDecision = "ACCEPT_FOR_CUSTOMER_REVIEW" | "REJECT";
export type EnterpriseStageStatus = "PASSED" | "FAILED" | "BLOCKED";
export const ENTERPRISE_STAGE_RECEIPT_SOURCE_STATUS = "RUNNING" as const;

export type EnterpriseJobStatus = "QUEUED" | "RUNNING" | "BLOCKED" | "FAILED" | "REVIEW_REQUIRED" | "HUMAN_REVIEW_ACCEPTED" | "HUMAN_REVIEW_REJECTED";

export class EnterpriseSolutionJobConflict extends Error {
  constructor(message: string) { super(message); this.name = "EnterpriseSolutionJobConflict"; }
}

export class EnterpriseSolutionJobUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "EnterpriseSolutionJobUnavailable"; }
}

async function guestRunnerExecutionVerified(): Promise<boolean> {
  return (await probeGuestRunnerExecutionReadiness()).verified;
}

async function database(scope: "runtime" | "worker" = "runtime") {
  const url = scope === "worker"
    ? process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL
    : process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  if (!url) {
    const credential = scope === "worker"
      ? "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL"
      : "SOLVEX_ENTERPRISE_DATABASE_URL";
    throw new EnterpriseSolutionJobUnavailable(`${credential} is unavailable; database access is fail-closed.`);
  }
  const { neon } = await import("@neondatabase/serverless");
  return neon(url);
}

async function verifierControlDatabase() {
  const url = process.env.SOLVEX_ENTERPRISE_VERIFIER_CONTROL_DATABASE_URL;
  if (!url) throw new EnterpriseSolutionJobUnavailable("Independent verifier control-plane database credential is unavailable.");
  const { neon } = await import("@neondatabase/serverless");
  return neon(url);
}

export function isEnterpriseSolutionReviewer(role: string): boolean {
  return ["OWNER", "ADMIN"].includes(role.toUpperCase());
}

export function validateEnterpriseReview(input: unknown): { decision: EnterpriseReviewDecision; notes: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Review must be a JSON object.");
  const value = input as Record<string, unknown>;
  const allowed: EnterpriseReviewDecision[] = ["ACCEPT_FOR_ANALYSIS", "RETURN_FOR_REVISION", "CLOSE"];
  if (typeof value.decision !== "string" || !allowed.includes(value.decision as EnterpriseReviewDecision)) {
    throw new TypeError("Decision must be ACCEPT_FOR_ANALYSIS, RETURN_FOR_REVISION, or CLOSE.");
  }
  const notes = value.notes === undefined ? "" : value.notes;
  if (typeof notes !== "string" || notes.trim().length > 2000) throw new TypeError("Review notes must be at most 2,000 characters.");
  return { decision: value.decision as EnterpriseReviewDecision, notes: notes.trim() };
}

export interface EnterpriseStageReceipt {
  stageNumber: number;
  status: EnterpriseStageStatus;
  durationMs: number;
  sourceSha256: string;
  customerEvidence: Record<string, unknown>;
  reason?: string;
}

export function validateEnterpriseStageReceipt(input: unknown): EnterpriseStageReceipt {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Stage receipt must be an object.");
  const value = input as Record<string, unknown>;
  if (!Number.isInteger(value.stageNumber) || Number(value.stageNumber) < 1 || Number(value.stageNumber) > 21) {
    throw new TypeError("stageNumber must be an integer from 1 through 21.");
  }
  if (!["PASSED", "FAILED", "BLOCKED"].includes(String(value.status))) throw new TypeError("Stage status must be PASSED, FAILED, or BLOCKED.");
  if (!Number.isInteger(value.durationMs) || Number(value.durationMs) < 0 || Number(value.durationMs) > 86_400_000) {
    throw new TypeError("durationMs must be a bounded non-negative integer.");
  }
  if (typeof value.sourceSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(value.sourceSha256)) {
    throw new TypeError("sourceSha256 must be a SHA-256 hex digest.");
  }
  if (!value.customerEvidence || typeof value.customerEvidence !== "object" || Array.isArray(value.customerEvidence)) {
    throw new TypeError("customerEvidence must be a redacted JSON object.");
  }
  const evidence = JSON.stringify(value.customerEvidence);
  if (evidence.length > 32_000) throw new TypeError("customerEvidence exceeds 32 KB.");
  const unsafeKey = /secret|token|password|credential|private.?key|authorization|internal.?reasoning|raw.?source|source.?code|prompt|email/i;
  const inspect = (item: unknown, depth = 0): void => {
    if (depth > 8) throw new TypeError("customerEvidence nesting exceeds 8 levels.");
    if (Array.isArray(item)) {
      if (item.length > 100) throw new TypeError("customerEvidence arrays are limited to 100 entries.");
      for (const child of item) inspect(child, depth + 1);
      return;
    }
    if (item && typeof item === "object") {
      for (const [key, child] of Object.entries(item as Record<string, unknown>)) {
        if (unsafeKey.test(key)) throw new TypeError("customerEvidence contains a restricted field name.");
        inspect(child, depth + 1);
      }
      return;
    }
    if (typeof item === "string" &&
        (/\bBearer\s+\S+/i.test(item) || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(item))) {
      throw new TypeError("customerEvidence contains an unredacted credential or email address.");
    }
  };
  inspect(value.customerEvidence);
  const reason = value.reason === undefined ? undefined : value.reason;
  if (reason !== undefined && (typeof reason !== "string" || reason.length > 1200)) {
    throw new TypeError("reason must be at most 1,200 characters.");
  }
  if (typeof reason === "string" &&
      (/\bBearer\s+\S+/i.test(reason) || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(reason))) {
    throw new TypeError("reason contains an unredacted credential or email address.");
  }
  return {
    stageNumber: Number(value.stageNumber),
    status: value.status as EnterpriseStageStatus,
    durationMs: Number(value.durationMs),
    sourceSha256: value.sourceSha256.toLowerCase(),
    customerEvidence: value.customerEvidence as Record<string, unknown>,
    reason: reason as string | undefined,
  };
}

/** Records an explicit human decision and changes only the tenant-scoped problem status. */
export async function reviewEnterpriseProblem(
  principal: { tenantId: string; userId: string },
  problemId: string,
  review: { decision: EnterpriseReviewDecision; notes: string },
) {
  const sql = await database();
  const reviewId = randomUUID();
  const nextStatus = review.decision === "ACCEPT_FOR_ANALYSIS" ? "QUEUED"
    : review.decision === "RETURN_FOR_REVISION" ? "IN_REVIEW" : "CLOSED";
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    ),
    changed AS (
      UPDATE solvex_enterprise.problem_submissions p
         SET status = ${nextStatus}, updated_at = NOW()
        FROM tenant_context
       WHERE p.tenant_id = tenant_context.tenant_id
         AND p.id = ${problemId}::uuid
         AND p.status IN ('RECEIVED','IN_REVIEW')
      RETURNING p.id, p.tenant_id
    ),
    review_event AS (
      INSERT INTO solvex_enterprise.problem_reviews
        (id, tenant_id, problem_id, reviewed_by, decision, notes)
      SELECT ${reviewId}::uuid, changed.tenant_id, changed.id,
             ${principal.userId}, ${review.decision}, ${review.notes}
        FROM changed
      RETURNING id, tenant_id, problem_id, decision, created_at
    )
    SELECT id, tenant_id, problem_id, decision, created_at FROM review_event
  `);
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Problem is not available for this review decision in the verified tenant.");
  return { ...rows[0], problem_status: nextStatus };
}

/** Creates a queued job only when an ACCEPT_FOR_ANALYSIS review exists for this tenant/problem. */
/** Records the submitting customer's explicit consent to run a bounded pre-purchase candidate trial. */
export async function authorizeEnterpriseCustomerTrial(
  principal: { tenantId: string; userId: string },
  problemId: string,
) {
  const sql = await database();
  const reviewId = randomUUID();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    ),
    eligible AS MATERIALIZED (
      SELECT p.id, p.tenant_id, p.status
        FROM solvex_enterprise.problem_submissions p
        CROSS JOIN tenant_context
       WHERE p.tenant_id = tenant_context.tenant_id
         AND p.id = ${problemId}::uuid
         AND p.submitted_by = ${principal.userId}
         AND p.status IN ('RECEIVED','IN_REVIEW','QUEUED')
       FOR UPDATE
    ),
    changed AS (
      UPDATE solvex_enterprise.problem_submissions p
         SET status = 'QUEUED', updated_at = NOW()
        FROM eligible
       WHERE p.tenant_id = eligible.tenant_id
         AND p.id = eligible.id
         AND p.status IN ('RECEIVED','IN_REVIEW')
      RETURNING p.id, p.tenant_id
    ),
    new_consent AS (
      INSERT INTO solvex_enterprise.problem_reviews
        (id, tenant_id, problem_id, reviewed_by, decision, notes)
      SELECT ${reviewId}::uuid, eligible.tenant_id, eligible.id,
             ${principal.userId}, 'CUSTOMER_ACCEPTED_FOR_TRIAL',
             'Submitting customer explicitly accepted bounded pre-purchase candidate testing.'
        FROM eligible
       WHERE NOT EXISTS (
         SELECT 1 FROM solvex_enterprise.problem_reviews prior
          WHERE prior.tenant_id = eligible.tenant_id
            AND prior.problem_id = eligible.id
            AND prior.reviewed_by = ${principal.userId}
            AND prior.decision = 'CUSTOMER_ACCEPTED_FOR_TRIAL'
       )
      RETURNING id, tenant_id, problem_id, decision, created_at
    ),
    consent AS (
      SELECT id, tenant_id, problem_id, decision, created_at FROM new_consent
      UNION ALL
      SELECT prior.id, prior.tenant_id, prior.problem_id, prior.decision, prior.created_at
        FROM solvex_enterprise.problem_reviews prior
        JOIN eligible ON eligible.tenant_id = prior.tenant_id AND eligible.id = prior.problem_id
       WHERE prior.reviewed_by = ${principal.userId}
         AND prior.decision = 'CUSTOMER_ACCEPTED_FOR_TRIAL'
         AND NOT EXISTS (SELECT 1 FROM new_consent)
       ORDER BY created_at DESC
       LIMIT 1
    )
    SELECT id, tenant_id, problem_id, decision, created_at FROM consent
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("This customer cannot start a trial for that problem, or a trial was already authorized.");
  }
  return rows[0];
}

export async function createEnterpriseSolutionJob(
  principal: { tenantId: string; userId: string },
  problemId: string,
) {
  const sql = await database();
  const jobId = randomUUID();
  const stages = ENTERPRISE_PIPELINE_STAGES.map((stageName, index) => ({ stage_number: index + 1, stage_name: `Stage ${index + 1}: ${stageName}` }));
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    ),
    authorized_problem AS MATERIALIZED (
      SELECT p.id AS problem_id, p.tenant_id, r.id AS review_id
        FROM solvex_enterprise.problem_submissions p
        JOIN solvex_enterprise.problem_reviews r
          ON r.tenant_id = p.tenant_id AND r.problem_id = p.id
        CROSS JOIN tenant_context
       WHERE p.tenant_id = tenant_context.tenant_id
         AND p.id = ${problemId}::uuid
         AND p.status = 'QUEUED'
         AND r.decision IN ('ACCEPT_FOR_ANALYSIS','CUSTOMER_ACCEPTED_FOR_TRIAL')
       ORDER BY r.created_at DESC
       LIMIT 1
    ),
    new_job AS (
      INSERT INTO solvex_enterprise.solution_jobs
        (id, tenant_id, problem_id, authorization_review_id, created_by, status)
      SELECT ${jobId}::uuid, authorized_problem.tenant_id, authorized_problem.problem_id,
             authorized_problem.review_id, ${principal.userId}, 'QUEUED'
        FROM authorized_problem
      ON CONFLICT (tenant_id, problem_id) DO NOTHING
      RETURNING id, tenant_id, problem_id, status, created_at
    ),
    existing_job AS (
      SELECT j.id, j.tenant_id, j.problem_id, j.status, j.created_at
        FROM solvex_enterprise.solution_jobs j
        JOIN authorized_problem a
          ON a.tenant_id = j.tenant_id AND a.problem_id = j.problem_id
       WHERE NOT EXISTS (SELECT 1 FROM new_job)
    ),
    effective_job AS (
      SELECT * FROM new_job
      UNION ALL
      SELECT * FROM existing_job
    ),
    stage_rows AS (
      INSERT INTO solvex_enterprise.solution_job_stage_evidence
        (id, tenant_id, solution_job_id, stage_number, stage_name, status)
      SELECT gen_random_uuid(), new_job.tenant_id, new_job.id,
             stage.stage_number, stage.stage_name, 'NOT_STARTED'
        FROM new_job
        CROSS JOIN jsonb_to_recordset(${JSON.stringify(stages)}::jsonb)
          AS stage(stage_number integer, stage_name text)
      RETURNING stage_number
    )
    SELECT effective_job.id, effective_job.tenant_id, effective_job.problem_id, effective_job.status,
           effective_job.created_at,
           (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
             WHERE s.tenant_id = effective_job.tenant_id
               AND s.solution_job_id = effective_job.id)::integer AS initialized_stages
      FROM effective_job
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("No accepted problem authorization exists, or a solution job already exists for this problem.");
  }
  const job = rows[0] as Record<string, unknown>;
  try {
    await attachEnterpriseProblemSupportingDocumentsToJob({
      tenantId: principal.tenantId,
      problemId,
      jobId: String(job.id),
    });
  } catch {
    throw new EnterpriseSolutionJobUnavailable("Supporting-document job association could not be confirmed; worker dispatch is blocked.");
  }
  return job;
}

/** Read the existing tenant-scoped job for a problem without creating a duplicate. */
export async function getEnterpriseSolutionJobForProblem(
  principal: { tenantId: string },
  problemId: string,
) {
  const sql = await database("runtime");
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id, j.tenant_id, j.problem_id, j.status, j.created_at
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.problem_id = ${problemId}::uuid
     LIMIT 1
  `;
  return rows[0] ?? null;
}

/**
 * Generate and persist a tenant-scoped Tether-Bubble proposal draft.
 * This is a deterministic heuristic proposal, not a worker execution or proof.
 */
export async function createEnterpriseSolutionProposal(
  principal: { tenantId: string; userId: string },
  jobId: string,
) {
  const sql = await database("runtime");
  const workRows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id AS job_id, j.status AS job_status,
           p.title, p.description, p.industry, p.constraints
      FROM solvex_enterprise.solution_jobs j
      JOIN solvex_enterprise.problem_submissions p
        ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
      CROSS JOIN tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
  `;
  const work = workRows[0] as {
    job_id?: string; job_status?: string; title?: string; description?: string;
    industry?: string; constraints?: unknown;
  } | undefined;
  if (!work) throw new EnterpriseSolutionJobConflict("Solution job is not visible in the verified tenant.");
  if (work.job_status !== "QUEUED") {
    throw new EnterpriseSolutionJobConflict("A proposal draft can only be generated for a queued, human-authorized job.");
  }
  let constraints: string[] = [];
  if (Array.isArray(work.constraints)) {
    constraints = work.constraints.filter((item): item is string => typeof item === "string");
  } else if (typeof work.constraints === "string") {
    try {
      const parsed: unknown = JSON.parse(work.constraints);
      if (Array.isArray(parsed)) constraints = parsed.filter((item): item is string => typeof item === "string");
    } catch { /* invalid stored constraints remain empty; no authority is inferred */ }
  }
  const proposal = generateTetherBubbleProposal({
    title: String(work.title ?? ""),
    description: String(work.description ?? ""),
    industry: String(work.industry ?? ""),
    constraints,
  });
  const proposalId = randomUUID();
  const inserted = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    INSERT INTO solvex_enterprise.solution_job_proposals
      (id, tenant_id, solution_job_id, created_by, generator_id, status,
       evidence_status, source_sha256, proposal_sha256, proposal)
    SELECT ${proposalId}::uuid, tenant_context.tenant_id, ${jobId}::uuid,
           ${principal.userId}, ${proposal.generator_id}, ${proposal.status},
           ${proposal.evidence_status}, ${proposal.input_sha256},
           ${proposal.proposal_sha256}, ${JSON.stringify(proposal)}::jsonb
      FROM tenant_context
    ON CONFLICT (tenant_id, solution_job_id) DO NOTHING
    RETURNING id, tenant_id, solution_job_id, generator_id, status,
              evidence_status, source_sha256, proposal_sha256, proposal, created_at
  `;
  const rows = inserted.length ? inserted : await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT id, tenant_id, solution_job_id, generator_id, status,
           evidence_status, source_sha256, proposal_sha256, proposal, created_at
      FROM solvex_enterprise.solution_job_proposals
      CROSS JOIN tenant_context
     WHERE tenant_id = tenant_context.tenant_id
       AND solution_job_id = ${jobId}::uuid
  `;
  const saved = rows[0] as Record<string, unknown> | undefined;
  if (!saved || saved.source_sha256 !== proposal.input_sha256 || saved.proposal_sha256 !== proposal.proposal_sha256) {
    throw new EnterpriseSolutionJobConflict("An existing proposal is bound to a different source snapshot; regenerate only through a new authorized job.");
  }
  return saved;
}

/** Read a proposal only inside the verified tenant boundary. */
export async function getEnterpriseSolutionProposal(
  principal: { tenantId: string },
  jobId: string,
) {
  const sql = await database("runtime");
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT id, tenant_id, solution_job_id, generator_id, status,
           evidence_status, source_sha256, proposal_sha256, proposal, created_at
      FROM solvex_enterprise.solution_job_proposals
      CROSS JOIN tenant_context
     WHERE tenant_id = tenant_context.tenant_id
       AND solution_job_id = ${jobId}::uuid
  `;
  const saved = rows[0] as Record<string, unknown> | undefined;
  if (!saved) return null;
  const proposal = saved.proposal as Record<string, unknown> | undefined;
  if (!proposal || proposal.input_sha256 !== saved.source_sha256 ||
      proposal.proposal_sha256 !== saved.proposal_sha256) {
    throw new EnterpriseSolutionJobUnavailable("Stored proposal digest binding could not be confirmed.");
  }
  return saved;
}

export async function getEnterpriseSolutionJob(
  principal: { tenantId: string },
  jobId: string,
  scope: "runtime" | "worker" = "runtime",
) {
  const sql = await database(scope);
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id, j.problem_id, j.status, j.created_by, j.worker_id, j.worker_profile,
           j.source_sha256, j.created_at, j.started_at, j.finished_at,
           jit_candidate.id AS jit_candidate_id,
           jit_candidate.candidate_sha256 AS jit_candidate_sha256,
           jit_candidate.artifact_format AS jit_candidate_format,
           COALESCE(jsonb_agg(jsonb_build_object(
             'stage_number', s.stage_number, 'stage_name', s.stage_name,
             'status', s.status, 'duration_ms', s.duration_ms,
             'source_sha256', s.source_sha256,
             'customer_evidence', s.customer_evidence, 'reason', s.reason,
             'recorded_at', s.recorded_at
           ) ORDER BY s.stage_number) FILTER (WHERE s.id IS NOT NULL), '[]'::jsonb) AS stages
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
      LEFT JOIN solvex_enterprise.solution_job_stage_evidence s
        ON s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
      LEFT JOIN LATERAL (
        SELECT c.id, c.candidate_sha256, c.artifact_format
          FROM solvex_enterprise.solution_job_jit_candidates c
         WHERE c.tenant_id = j.tenant_id
           AND c.solution_job_id = j.id
           AND c.source_sha256 = j.source_sha256
         ORDER BY c.created_at DESC
         LIMIT 1
      ) jit_candidate ON TRUE
     WHERE j.tenant_id = tenant_context.tenant_id AND j.id = ${jobId}::uuid
     GROUP BY j.id, jit_candidate.id, jit_candidate.candidate_sha256, jit_candidate.artifact_format
  `);
  const job = rows[0] ?? null;
  const guestTestAvailable = job ? await guestRunnerExecutionVerified() : false;
  // Stage 22 product readback (runtime scope only: the worker completion
  // path merges its own Stage 22 summary and must not fail on this read).
  // Tenant-scoped lookup; absent/unavailable => all product fields null.
  const productFields: Stage22ProductFields = job && scope === "runtime"
    ? await getStage22ProductForJob(principal, jobId)
        .then(record => projectStage22ProductFields(record))
        .catch(() => ({ ...STAGE22_PRODUCT_FIELDS_ABSENT }))
    : { ...STAGE22_PRODUCT_FIELDS_ABSENT };
  return job ? {
    ...job,
    ...productFields,
    guest_test_available: guestTestAvailable,
  } : null;
}

/** Issue a short-lived, bounded Stage 4 test grant to the customer who submitted this job. */
export async function createEnterpriseCustomerGuestTestGrant(
  principal: { tenantId: string; userId: string },
  jobId: string,
) {
  const runnerProbe = await probeGuestRunnerExecutionReadiness();
  if (!runnerProbe.verified) {
    const missing = runnerProbe.missing.length ? `; missing=${runnerProbe.missing.join(",")}` : "";
    throw new EnterpriseSolutionJobUnavailable(
      `Guest runner is not EXECUTION_VERIFIED (${runnerProbe.reason})${missing}; no customer test grant will be issued.`,
    );
  }
  const policySha256 = process.env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256?.trim().toLowerCase() ?? "";
  if (!/^[a-f0-9]{64}$/.test(policySha256)) {
    throw new EnterpriseSolutionJobUnavailable("Guest sandbox policy digest is not configured; customer testing remains unavailable.");
  }
  const sql = await database();
  const eligible = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id AS job_id, j.tenant_id, c.id AS candidate_id,
           c.candidate_sha256 AS artifact_sha256, c.object_key, c.storage_profile
      FROM solvex_enterprise.solution_jobs j
      JOIN solvex_enterprise.problem_submissions p
        ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
      JOIN solvex_enterprise.solution_job_jit_candidates c
        ON c.tenant_id = j.tenant_id AND c.solution_job_id = j.id
       AND c.source_sha256 = j.source_sha256
      CROSS JOIN tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
       AND j.status = 'REVIEW_REQUIRED'
       AND j.created_by = ${principal.userId}
       AND p.submitted_by = ${principal.userId}
       AND c.content_type = 'text/plain'
       AND c.artifact_format = 'node-esm-default-function-v1'
       AND c.runtime_policy_sha256 = ${policySha256}
       AND EXISTS (
         SELECT 1 FROM solvex_enterprise.problem_reviews r
          WHERE r.tenant_id = j.tenant_id AND r.problem_id = j.problem_id
            AND r.reviewed_by = ${principal.userId}
            AND r.decision = 'CUSTOMER_ACCEPTED_FOR_TRIAL'
       )
       AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
             WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
               AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
       AND NOT EXISTS (
         SELECT 1 FROM solvex_enterprise.solution_job_stage_evidence s
          WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
            AND (s.status <> 'PASSED' OR s.source_sha256 IS DISTINCT FROM j.source_sha256)
       )
       AND NOT EXISTS (
         SELECT 1 FROM solvex_enterprise.solution_job_verifications v
          WHERE v.tenant_id = j.tenant_id AND v.solution_job_id = j.id
       )
     LIMIT 1
  `);
  if (eligible.length !== 1) {
    throw new EnterpriseSolutionJobConflict("Customer testing requires the submitting customer, a completed JIT artifact, 21 passed stage receipts, and no prior independent verification.");
  }
  const artifact = eligible[0] as Record<string, unknown>;
  const grantId = randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const issued = issueGuestTestGrantToken({
    tenantId: principal.tenantId,
    grantId,
    jobId: String(artifact.job_id),
    candidateId: String(artifact.candidate_id),
    artifactSha256: String(artifact.artifact_sha256),
    expiresAt: expiresAt.toISOString(),
  });
  await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    ),
    expired AS (
      UPDATE solvex_enterprise.guest_test_grants
         SET status = 'expired'
       WHERE tenant_id = ${principal.tenantId}
         AND solution_job_id = ${jobId}::uuid
         AND status = 'active'
         AND expires_at <= NOW()
      RETURNING id
    ),
    inserted AS (
      INSERT INTO solvex_enterprise.guest_test_grants
        (id, tenant_id, solution_job_id, candidate_id, artifact_sha256,
         object_key, storage_profile, artifact_format, runtime_policy_sha256,
         token_sha256, authorized_by, status, max_runs, runs_used, expires_at)
      SELECT ${grantId}::uuid, j.tenant_id, j.id, c.id, c.candidate_sha256,
             c.object_key, c.storage_profile, c.artifact_format,
             c.runtime_policy_sha256, ${issued.tokenHash}, ${principal.userId},
             'active', 3, 0, ${expiresAt.toISOString()}::timestamptz
        FROM solvex_enterprise.solution_jobs j
        JOIN solvex_enterprise.problem_submissions p
          ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
        JOIN solvex_enterprise.solution_job_jit_candidates c
          ON c.tenant_id = j.tenant_id AND c.solution_job_id = j.id
         AND c.id = ${artifact.candidate_id}::uuid
         AND c.candidate_sha256 = ${artifact.artifact_sha256}
         AND c.source_sha256 = j.source_sha256
        CROSS JOIN tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${jobId}::uuid
         AND j.status = 'REVIEW_REQUIRED'
         AND j.created_by = ${principal.userId}
         AND p.submitted_by = ${principal.userId}
         AND c.content_type = 'text/plain'
         AND c.artifact_format = 'node-esm-default-function-v1'
         AND EXISTS (
           SELECT 1 FROM solvex_enterprise.problem_reviews r
            WHERE r.tenant_id = j.tenant_id AND r.problem_id = j.problem_id
              AND r.reviewed_by = ${principal.userId}
              AND r.decision = 'CUSTOMER_ACCEPTED_FOR_TRIAL'
         )
         AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
               WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                 AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
         AND NOT EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_stage_evidence s
            WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
              AND (s.status <> 'PASSED' OR s.source_sha256 IS DISTINCT FROM j.source_sha256)
         )
         AND NOT EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_verifications v
            WHERE v.tenant_id = j.tenant_id AND v.solution_job_id = j.id
         )
       ON CONFLICT (tenant_id, solution_job_id) WHERE status = 'active' DO NOTHING
       RETURNING id
    )
    SELECT id FROM inserted
  `);
  const insertedRows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    SELECT id FROM solvex_enterprise.guest_test_grants
     WHERE tenant_id = ${principal.tenantId}
       AND id = ${grantId}::uuid
       AND token_sha256 = ${issued.tokenHash}
  `);
  if (insertedRows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("An active customer test grant already exists or the job changed before grant issuance.");
  }
  return {
    state: "CUSTOMER_GUEST_TEST_GRANT_CREATED",
    grantId,
    jobId: String(artifact.job_id),
    candidateId: String(artifact.candidate_id),
    artifactSha256: String(artifact.artifact_sha256),
    grantToken: issued.token,
    expiresAt: expiresAt.toISOString(),
    maxRuns: 3,
    trialStage: 4,
    independentVerification: "NOT_PERFORMED",
    purchaseAuthorized: false,
    publicationAuthorized: false,
    releaseAuthorized: false,
    paymentsEnabled: false,
    sourceDownloadAllowed: false,
  };
}

/** Revoke a customer's own short-lived Stage 4 grant immediately. */
export async function revokeEnterpriseCustomerGuestTestGrant(
  principal: { tenantId: string; userId: string },
  jobId: string,
  grantId: string,
) {
  const sql = await database();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    ),
    revoked AS (
      UPDATE solvex_enterprise.guest_test_grants g
         SET status = 'revoked',
             revoked_at = NOW(),
             revocation_reason = 'Customer revoked the Stage 4 guest test grant.'
        FROM solvex_enterprise.solution_jobs j
        JOIN solvex_enterprise.problem_submissions p
          ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
        CROSS JOIN tenant_context
       WHERE g.tenant_id = tenant_context.tenant_id
         AND g.id = ${grantId}::uuid
         AND g.solution_job_id = j.id
         AND j.tenant_id = g.tenant_id
         AND j.id = ${jobId}::uuid
         AND g.authorized_by = ${principal.userId}
         AND p.submitted_by = ${principal.userId}
         AND g.status = 'active'
       RETURNING g.id, g.revoked_at
    )
    SELECT id, revoked_at FROM revoked
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("The guest test grant is not active or does not belong to this submitting customer and job.");
  }
  return { grantId: String(rows[0].id), revokedAt: rows[0].revoked_at };
}

/** Canonical source binding: document text is never embedded, only safe metadata and content digests. */
export function serializeEnterpriseSourceArtifact(input: {
  title: string; description: string; industry: string; constraints: string[]; expected_outcome?: string | null;
  engineering_spec?: Record<string, string> | null;
  supporting_documents?: Array<{ id: string; problemId: string; filename: string; mimeType: string; sizeBytes: number; sha256: string; extractionStatus: string; extractedSha256: string | null }>;
}): Buffer {
  const supporting_documents = (input.supporting_documents ?? []).map(document => ({
    id: document.id, problem_id: document.problemId, filename: document.filename, mime_type: document.mimeType,
    size_bytes: document.sizeBytes, original_sha256: document.sha256, extraction_status: document.extractionStatus,
    extracted_sha256: document.extractedSha256,
  }));
  return Buffer.from(JSON.stringify({ title: input.title, description: input.description, industry: input.industry,
    constraints: input.constraints, expected_outcome: input.expected_outcome ?? null,
    engineering_spec: input.engineering_spec ?? null, supporting_documents }), "utf8");
}

export async function loadEnterpriseWorkItem(principal: { tenantId: string }, jobId: string, scope: "runtime" | "worker" = "worker") {
  const sql = await database(scope);
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id AS job_id, j.status AS job_status, j.worker_id, j.source_sha256,
           jit_candidate.id AS jit_candidate_id,
           p.id AS problem_id, p.title, p.description, p.industry, p.constraints, p.expected_outcome, p.engineering_spec,
           COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
             'stage_number', s.stage_number,
             'status', s.status,
             'customer_evidence', CASE WHEN s.stage_number = 1 THEN s.customer_evidence ELSE NULL END
           )) FILTER (WHERE s.id IS NOT NULL), '[]'::jsonb) AS stages,
           COALESCE((SELECT jsonb_agg(jsonb_build_object(
             'id', a.id, 'file_name', a.file_name, 'content_type', a.content_type,
             'size_bytes', a.size_bytes, 'sha256', a.sha256,
             'content_base64', encode(a.content, 'base64')
           ) ORDER BY a.created_at)
           FROM solvex_enterprise.problem_attachments a
           WHERE a.tenant_id = p.tenant_id AND a.problem_id = p.id), '[]'::jsonb) AS attachments
      FROM solvex_enterprise.solution_jobs j
      JOIN solvex_enterprise.problem_submissions p
        ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
      CROSS JOIN tenant_context
      LEFT JOIN solvex_enterprise.solution_job_stage_evidence s
        ON s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
      LEFT JOIN LATERAL (
        SELECT c.id
          FROM solvex_enterprise.solution_job_jit_candidates c
         WHERE c.tenant_id = j.tenant_id AND c.solution_job_id = j.id
           AND c.source_sha256 = j.source_sha256
         ORDER BY c.created_at DESC LIMIT 1
      ) jit_candidate ON TRUE
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
    GROUP BY j.id, p.id, jit_candidate.id
  `);
  const row = rows[0];
  if (!row) return null;
  const supporting_documents = await loadEnterpriseProblemSupportingDocumentsForWorker(
    { tenantId: principal.tenantId, problemId: String(row.problem_id), jobId: String(jobId) }, scope,
  );
  return { ...row, supporting_documents };
}

/** Confirms a completed, tenant-bound worker result before the control plane stores its source bytes. */
export async function createEnterpriseCompletedJobDispatchConfirmationStore(): Promise<EnterpriseWorkerReplayStore> {
  const sql = await database("runtime");
  return {
    async consume(input) {
      if (input.expiresAt.getTime() <= Date.now()) return false;
      const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
        WITH tenant_context AS MATERIALIZED (
          SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
        )
        SELECT j.id
          FROM solvex_enterprise.solution_jobs j
          CROSS JOIN tenant_context
         WHERE j.tenant_id = tenant_context.tenant_id
           AND j.id = ${input.jobId}::uuid
           AND j.status = 'REVIEW_REQUIRED'
           AND j.worker_id = ${input.workerId}
           AND j.source_sha256 IS NOT NULL
           AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
                 WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                   AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
           AND NOT EXISTS (
             SELECT 1 FROM solvex_enterprise.solution_job_stage_evidence s
              WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                AND s.status <> 'PASSED'
           )
         LIMIT 1
      `);
      return rows.length === 1;
    },
  };
}

export function validateEnterpriseSolutionReview(input: unknown): { decision: EnterpriseSolutionReviewDecision; notes: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Solution review must be a JSON object.");
  const value = input as Record<string, unknown>;
  const allowed: EnterpriseSolutionReviewDecision[] = ["ACCEPT_FOR_CUSTOMER_REVIEW", "REJECT"];
  if (typeof value.decision !== "string" || !allowed.includes(value.decision as EnterpriseSolutionReviewDecision)) {
    throw new TypeError("Decision must be ACCEPT_FOR_CUSTOMER_REVIEW or REJECT.");
  }
  const notes = value.notes === undefined ? "" : value.notes;
  if (typeof notes !== "string" || notes.trim().length > 2000) throw new TypeError("Solution review notes must be at most 2,000 characters.");
  return { decision: value.decision as EnterpriseSolutionReviewDecision, notes: notes.trim() };
}

function canonicalEvidenceJson(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (item instanceof Date) return item.toISOString();
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      return Object.fromEntries(Object.keys(record).sort().map(key => [key, normalize(record[key])]));
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}

/**
 * Stage 5 verifier input. It binds the exact private source artifact, all 21
 * persisted enterprise stage receipts, and the successful Stage 4 customer-test
 * receipt for that same immutable artifact digest.
 */
export async function getEnterpriseEvidenceBundleForVerifier(
  principal: { tenantId: string },
  jobId: string,
) {
  const sql = await verifierControlDatabase();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id AS job_id, j.tenant_id, j.worker_id, j.worker_profile, j.status AS job_status,
           j.source_sha256,
           p.title AS problem_title, p.description AS problem_description,
           p.industry AS problem_industry, p.constraints AS problem_constraints,
           a.object_key, a.storage_profile, a.artifact_sha256, a.content_type, a.size_bytes,
           candidate.id AS jit_candidate_id,
           candidate.object_key AS jit_candidate_object_key,
           candidate.storage_profile AS jit_candidate_storage_profile,
           candidate.candidate_sha256 AS jit_candidate_sha256,
           candidate.content_type AS jit_candidate_content_type,
           candidate.artifact_format AS jit_candidate_artifact_format,
           candidate.runtime_policy_sha256 AS jit_candidate_policy_sha256,
           candidate.size_bytes AS jit_candidate_size_bytes,
           customer_test.id AS customer_test_receipt_id,
           customer_test.grant_id AS customer_test_grant_id,
           customer_test.candidate_id AS customer_test_candidate_id,
           customer_test.guest_run_id AS customer_test_guest_run_id,
           customer_test.artifact_sha256 AS customer_test_artifact_sha256,
           customer_test.outcome AS customer_test_outcome,
           customer_test.passed AS customer_test_passed,
           customer_test.receipt AS customer_test_receipt,
           customer_test.created_at AS customer_test_created_at,
           s.stage_number, s.stage_name, s.status, s.duration_ms,
           s.source_sha256 AS stage_source_sha256,
           s.customer_evidence, s.reason, s.recorded_at
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
      JOIN solvex_enterprise.problem_submissions p
        ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
      JOIN solvex_enterprise.solution_job_artifacts a
        ON a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
       AND a.artifact_sha256 = j.source_sha256
      JOIN solvex_enterprise.solution_job_jit_candidates candidate
        ON candidate.tenant_id = j.tenant_id
       AND candidate.solution_job_id = j.id
       AND candidate.source_sha256 = j.source_sha256
      JOIN LATERAL (
        SELECT t.id, t.grant_id, t.candidate_id, t.guest_run_id, t.artifact_sha256, t.outcome,
               t.passed, t.receipt, t.created_at
          FROM solvex_enterprise.solution_job_customer_test_receipts t
         WHERE t.tenant_id = j.tenant_id
           AND t.solution_job_id = j.id
           AND t.candidate_id = candidate.id
           AND t.artifact_sha256 = candidate.candidate_sha256
           AND t.outcome = 'SUCCEEDED'
           AND t.passed = TRUE
         ORDER BY t.created_at DESC
         LIMIT 1
      ) customer_test ON TRUE
      JOIN solvex_enterprise.solution_job_stage_evidence s
        ON s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
       AND j.status = 'REVIEW_REQUIRED'
     ORDER BY s.stage_number
  `);
  if (rows.length !== 21 || rows.some((row: Record<string, unknown>, index: number) =>
    Number(row.stage_number) !== index + 1 || row.status !== "PASSED" ||
    row.stage_source_sha256 !== rows[0]?.source_sha256)) {
    throw new EnterpriseSolutionJobConflict("Independent verification requires all 21 ordered, passed stage receipts bound to one source digest.");
  }
  const first = rows[0] as Record<string, unknown>;
  const bundle = {
    tenant_id: String(first.tenant_id),
    job_id: String(first.job_id),
    worker_id: String(first.worker_id),
    worker_profile: String(first.worker_profile),
    source_sha256: String(first.source_sha256),
    problem: {
      title: String(first.problem_title),
      description: String(first.problem_description),
      industry: String(first.problem_industry),
      constraints: Array.isArray(first.problem_constraints) ? first.problem_constraints : [],
    },
    artifact: {
      object_key: String(first.object_key),
      storage_profile: String(first.storage_profile),
      artifact_sha256: String(first.artifact_sha256),
      content_type: String(first.content_type),
      size_bytes: Number(first.size_bytes),
    },
    jit_candidate: {
      candidate_id: String(first.jit_candidate_id),
      object_key: String(first.jit_candidate_object_key),
      storage_profile: String(first.jit_candidate_storage_profile),
      artifact_sha256: String(first.jit_candidate_sha256),
      content_type: String(first.jit_candidate_content_type),
      artifact_format: String(first.jit_candidate_artifact_format),
      runtime_policy_sha256: String(first.jit_candidate_policy_sha256),
      size_bytes: Number(first.jit_candidate_size_bytes),
    },
    customer_test: {
      receipt_id: String(first.customer_test_receipt_id),
      grant_id: String(first.customer_test_grant_id),
      candidate_id: String(first.customer_test_candidate_id),
      guest_run_id: String(first.customer_test_guest_run_id),
      artifact_sha256: String(first.customer_test_artifact_sha256),
      outcome: String(first.customer_test_outcome),
      passed: first.customer_test_passed === true,
      receipt: first.customer_test_receipt,
      created_at: first.customer_test_created_at instanceof Date
        ? first.customer_test_created_at.toISOString()
        : new Date(String(first.customer_test_created_at)).toISOString(),
    },
    stages: rows.map((row: Record<string, unknown>) => ({
      stage_number: Number(row.stage_number),
      stage_name: String(row.stage_name),
      status: String(row.status),
      duration_ms: Number(row.duration_ms),
      source_sha256: String(row.stage_source_sha256),
      customer_evidence: row.customer_evidence,
      reason: row.reason === null ? null : String(row.reason),
      recorded_at: row.recorded_at instanceof Date
        ? row.recorded_at.toISOString() : new Date(String(row.recorded_at)).toISOString(),
    })),
  };
  const evidenceBundleSha256 = createHash("sha256").update(canonicalEvidenceJson(bundle)).digest("hex");
  return { bundle, evidenceBundleSha256 };
}


/** Persist an integrity-only assessment separately from signed factual verification. */
export async function recordEnterpriseIntegrityAssessment(input: {
  tenantId: string;
  jobId: string;
  assessment: {
    state: "ASSESSMENT_COMPLETE" | "ASSESSMENT_BLOCKED";
    integrity: "VERIFIED" | "FAILED";
    factual_verdict: "UNVERIFIED";
    release_authorization: "BLOCKED";
    attestation: "NOT_ISSUED";
    verifier_id: string;
    source_sha256?: string;
    evidence_bundle_sha256?: string;
    [key: string]: unknown;
  };
}) {
  const { tenantId, jobId, assessment } = input;
  if (!tenantId || !jobId ||
      !/^[a-f0-9]{64}$/.test(assessment.source_sha256 ?? "") ||
      !/^[a-f0-9]{64}$/.test(assessment.evidence_bundle_sha256 ?? "") ||
      !assessment.verifier_id ||
      !["ASSESSMENT_COMPLETE", "ASSESSMENT_BLOCKED"].includes(assessment.state) ||
      !["VERIFIED", "FAILED"].includes(assessment.integrity) ||
      assessment.factual_verdict !== "UNVERIFIED" ||
      assessment.release_authorization !== "BLOCKED" ||
      assessment.attestation !== "NOT_ISSUED") {
    throw new EnterpriseSolutionJobConflict("Integrity assessment is malformed or attempts to cross the factual-verification/release boundary.");
  }
  const sql = await database();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${tenantId}, true) AS tenant_id
    )
    INSERT INTO solvex_enterprise.solution_job_integrity_assessments
      (id, tenant_id, solution_job_id, verifier_id, source_sha256,
       evidence_bundle_sha256, assessment_state, integrity_verdict,
       factual_verdict, release_authorization, attestation, assessment)
    SELECT ${randomUUID()}::uuid, j.tenant_id, j.id, ${assessment.verifier_id},
           ${assessment.source_sha256}, ${assessment.evidence_bundle_sha256},
           ${assessment.state}, ${assessment.integrity}, 'UNVERIFIED',
           'BLOCKED', 'NOT_ISSUED', ${JSON.stringify(assessment)}::jsonb
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
       AND j.status = 'REVIEW_REQUIRED'
       AND j.source_sha256 = ${assessment.source_sha256}
       AND EXISTS (
         SELECT 1 FROM solvex_enterprise.solution_job_artifacts a
          WHERE a.tenant_id = j.tenant_id
            AND a.solution_job_id = j.id
            AND a.artifact_sha256 = j.source_sha256
       )
       AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
             WHERE s.tenant_id = j.tenant_id
               AND s.solution_job_id = j.id
               AND s.status = 'PASSED'
               AND s.source_sha256 = j.source_sha256) = 21
    ON CONFLICT (tenant_id, solution_job_id, evidence_bundle_sha256, verifier_id)
    DO UPDATE SET
      assessment_state = EXCLUDED.assessment_state,
      integrity_verdict = EXCLUDED.integrity_verdict,
      factual_verdict = 'UNVERIFIED',
      release_authorization = 'BLOCKED',
      attestation = 'NOT_ISSUED',
      assessment = EXCLUDED.assessment
    RETURNING id, tenant_id, solution_job_id, verifier_id, assessment_state,
              integrity_verdict, factual_verdict, release_authorization,
              attestation, source_sha256, evidence_bundle_sha256, created_at
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("Integrity assessment was not durably recorded: tenant/job/source/evidence binding, 21-stage receipt, job state, or idempotency check failed.");
  }
  return rows[0];
}

/** Persist a separately signed verifier result only against the exact stored evidence digest. */
export async function recordEnterpriseVerifierAttestation(
  attestation: VerifiedEnterpriseVerifierAttestation,
) {
  const verified = assertVerifiedEnterpriseVerifierAttestation(attestation);
  const claims = verified.claims;
  const bundle = await getEnterpriseEvidenceBundleForVerifier(
    { tenantId: claims.tenant_id }, claims.job_id,
  );
  if (bundle.evidenceBundleSha256 !== claims.evidence_bundle_sha256 ||
      bundle.bundle.worker_id !== claims.worker_id ||
      bundle.bundle.source_sha256 !== claims.source_sha256 ||
      claims.verifier_id === bundle.bundle.worker_id) {
    throw new EnterpriseSolutionJobConflict("Independent verifier attestation does not match the current tenant/job/worker/source/evidence bundle.");
  }
  const sql = await verifierControlDatabase();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    ),
    recorded AS (
      INSERT INTO solvex_enterprise.solution_job_verifications
        (id, tenant_id, solution_job_id, verifier_id, verifier_profile,
         source_sha256, evidence_bundle_sha256, verdict, key_id,
         signed_payload, signature_base64, payload_sha256, signature_sha256, verified_at)
      SELECT ${randomUUID()}::uuid, j.tenant_id, j.id, ${claims.verifier_id},
             ${claims.verifier_profile}, ${claims.source_sha256},
             ${claims.evidence_bundle_sha256}, ${claims.verdict}, ${claims.kid},
             ${JSON.stringify(claims)}::jsonb, ${verified.signatureBase64},
             ${verified.payloadSha256}, ${verified.signatureSha256}, NOW()
        FROM solvex_enterprise.solution_jobs j
        CROSS JOIN tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${claims.job_id}::uuid
         AND j.status = 'REVIEW_REQUIRED'
         AND j.worker_id = ${claims.worker_id}
         AND j.source_sha256 = ${claims.source_sha256}
         AND EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_artifacts a
            WHERE a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
              AND a.artifact_sha256 = j.source_sha256
         )
         AND ${claims.verifier_id} <> j.worker_id
         AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
               WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                 AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
      ON CONFLICT (tenant_id, solution_job_id) DO NOTHING
      RETURNING id, tenant_id, solution_job_id, verifier_id, verdict, evidence_bundle_sha256, created_at
    ),
    existing AS (
      SELECT v.id, v.tenant_id, v.solution_job_id, v.verifier_id, v.verdict,
             v.evidence_bundle_sha256, v.created_at
        FROM solvex_enterprise.solution_job_verifications v
       WHERE v.tenant_id = ${claims.tenant_id}
         AND v.solution_job_id = ${claims.job_id}::uuid
         AND v.verifier_id = ${claims.verifier_id}
         AND v.source_sha256 = ${claims.source_sha256}
         AND v.evidence_bundle_sha256 = ${claims.evidence_bundle_sha256}
         AND NOT EXISTS (SELECT 1 FROM recorded)
    ),
    effective AS (
      SELECT * FROM recorded
      UNION ALL
      SELECT * FROM existing
    ),
    rejected AS (
      UPDATE solvex_enterprise.solution_jobs j
         SET status = 'BLOCKED', finished_at = NOW()
        FROM effective r
       WHERE r.tenant_id = j.tenant_id AND r.solution_job_id = j.id
         AND r.verdict = 'REJECTED'
      RETURNING j.id
    )
    SELECT effective.*, (SELECT count(*) FROM rejected)::integer AS job_blocked
      FROM effective
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("Verifier attestation was not recorded: job state, source digest, evidence digest, or uniqueness check failed.");
  }
  const marketplaceCandidate = rows[0].verdict === "VERIFIED"
    ? await ensureMarketplaceCandidateFromVerifiedJob({
        tenantId: claims.tenant_id,
        jobId: claims.job_id,
        attestationId: String(rows[0].id),
      })
    : null;
  if (marketplaceCandidate && rows[0].verdict === "VERIFIED") {
    try {
      const artifact = await getEnterpriseSourceArtifactForVerifier(
        { tenantId: claims.tenant_id }, claims.job_id,
      );
      const job = await getEnterpriseSolutionJob({ tenantId: claims.tenant_id }, claims.job_id);
      await advanceMarketplaceLifecycle({
        tenantId: claims.tenant_id,
        jobId: claims.job_id,
        candidateId: marketplaceCandidate.id ? String(marketplaceCandidate.id) : null,
        displayName: String(marketplaceCandidate.title ?? "Untitled product"),
        description: String(marketplaceCandidate.description ?? ""),
        category: "jit_function",
        platform: "server",
        format: "node-esm-default-function-v1",
        bytes: artifact.jitCandidate,
        sourceSha256: artifact.sourceSha256,
        generatorId: String(job?.worker_id ?? claims.verifier_id),
        passedStageCount: 21,
        integrityVerdict: "VERIFIED",
      });
    } catch {
      // The verifier attestation is durable, but the marketplace handoff is a separate
      // required persistence step. Surface failure so callers can retry the same
      // idempotent attestation and complete lifecycle persistence; never report a
      // successful handoff while the canonical product record is missing.
      throw new EnterpriseSolutionJobUnavailable(
        "MARKETPLACE_LIFECYCLE_HANDOFF_FAILED: independently verified artifact could not be persisted to the canonical marketplace lifecycle.",
      );
    }
  }
  return { ...rows[0], marketplace_candidate: marketplaceCandidate };
}

/** Customer-safe evidence is released only after independent verification and separate human acceptance. */
export async function getEnterpriseCustomerEvidence(
  principal: { tenantId: string },
  jobId: string,
) {
  const sql = await database();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id AS job_id, s.stage_number, s.stage_name, s.status,
           s.duration_ms, s.customer_evidence
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
      JOIN solvex_enterprise.solution_job_verifications v
        ON v.tenant_id = j.tenant_id AND v.solution_job_id = j.id
       AND v.verdict = 'VERIFIED' AND v.source_sha256 = j.source_sha256
      JOIN solvex_enterprise.solution_job_artifacts a
        ON a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
       AND a.artifact_sha256 = j.source_sha256
      JOIN solvex_enterprise.solution_job_stage_evidence s
        ON s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
       AND j.status = 'HUMAN_REVIEW_ACCEPTED'
       AND s.status = 'PASSED'
     ORDER BY s.stage_number
  `);
  if (rows.length !== 21) return null;
  const productFields: Stage22ProductFields = await getStage22ProductForJob(principal, jobId)
    .then(record => projectStage22ProductFields(record))
    .catch(() => ({ ...STAGE22_PRODUCT_FIELDS_ABSENT }));
  return {
    job_id: String(rows[0].job_id),
    ...productFields,
    state: "CUSTOMER_EVIDENCE_RELEASED",
    stages: rows.map((row: Record<string, unknown>) => ({
      stage_number: Number(row.stage_number),
      stage_name: String(row.stage_name),
      status: String(row.status),
      duration_ms: Number(row.duration_ms),
      evidence: row.customer_evidence,
    })),
  };
}

/** Final human review is allowed only after all 21 persisted stage receipts passed. */
export async function reviewEnterpriseSolutionJob(
  principal: { tenantId: string; userId: string },
  jobId: string,
  review: { decision: EnterpriseSolutionReviewDecision; notes: string },
) {
  const sql = await database();
  const reviewId = randomUUID();
  const nextStatus = review.decision === "ACCEPT_FOR_CUSTOMER_REVIEW"
    ? "HUMAN_REVIEW_ACCEPTED" : "HUMAN_REVIEW_REJECTED";
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    ),
    changed AS (
      UPDATE solvex_enterprise.solution_jobs j
         SET status = ${nextStatus}, finished_at = COALESCE(j.finished_at, NOW())
        FROM tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${jobId}::uuid
         AND j.status = 'REVIEW_REQUIRED'
         AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
               WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                 AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
         AND EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_artifacts a
            WHERE a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
              AND a.artifact_sha256 = j.source_sha256
         )
         AND EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_verifications v
            WHERE v.tenant_id = j.tenant_id AND v.solution_job_id = j.id
              AND v.verdict = 'VERIFIED'
              AND v.source_sha256 = j.source_sha256
         )
      RETURNING j.id, j.tenant_id
    ),
    review_event AS (
      INSERT INTO solvex_enterprise.solution_job_reviews
        (id, tenant_id, solution_job_id, reviewed_by, decision, notes)
      SELECT ${reviewId}::uuid, changed.tenant_id, changed.id,
             ${principal.userId}, ${review.decision}, ${review.notes}
        FROM changed
      RETURNING id, tenant_id, solution_job_id, decision, created_at
    )
    SELECT id, tenant_id, solution_job_id, decision, created_at FROM review_event
  `);
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Solution job is not eligible for final human review in this tenant; all 21 stages must be PASSED.");
  return { ...rows[0], job_status: nextStatus };
}

/**
 * Worker-side state transition. This is deliberately not exposed as a public HTTP
 * route: only a separately authenticated enterprise worker may call it. The
 * current legacy SolutionPipeline is not a valid executor because it writes to
 * TENANT_SOVEREIGN_ROOT and mutates global marketplace state.
 */
import { assertVerifiedEnterpriseWorkerDispatch, type VerifiedEnterpriseWorkerDispatch } from "./worker-boundary.js";

/**
 * Internal worker transition. The dispatch must have passed Ed25519 signature,
 * issuer/audience/scope, time, job/tenant binding, and one-time nonce checks.
 * No caller-supplied booleans can assert sandbox isolation or worker identity.
 */
/** Reserve a queued job in the control plane before acknowledging the customer request. */
export async function reserveEnterpriseSolutionJobDispatch(input: {
  tenantId: string;
  jobId: string;
  workerId: string;
  workerProfile: string;
  sourceSha256: string;
}) {
  if (!input.tenantId || !input.jobId || !input.workerId || !input.workerProfile ||
      !/^[a-f0-9]{64}$/i.test(input.sourceSha256)) {
    throw new TypeError("Worker dispatch reservation claims are invalid.");
  }
  const sql = await database("runtime");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.solution_jobs j
       SET status = 'RUNNING', worker_id = ${input.workerId},
           worker_profile = ${input.workerProfile}, source_sha256 = ${input.sourceSha256.toLowerCase()},
           started_at = NOW()
      FROM tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${input.jobId}::uuid
       AND j.status = 'QUEUED'
    RETURNING j.id, j.status, j.worker_id, j.worker_profile, j.source_sha256, j.started_at
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("Job dispatch could not be reserved for this verified tenant and queued job.");
  }
  return rows[0];
}

/** Fail a reserved dispatch closed if the remote worker rejects it before a stage receipt is written. */
export async function blockEnterpriseSolutionJobDispatch(input: {
  tenantId: string;
  jobId: string;
  workerId: string;
  sourceSha256: string;
}) {
  const sql = await database("runtime");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.solution_jobs j
       SET status = 'BLOCKED', finished_at = NOW()
      FROM tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${input.jobId}::uuid
       AND j.status = 'RUNNING'
       AND j.worker_id = ${input.workerId}
       AND j.source_sha256 = ${input.sourceSha256}
    RETURNING j.id, j.status, j.finished_at
  `);
  return rows[0] ?? null;
}

export async function startEnterpriseSolutionJob(dispatch: VerifiedEnterpriseWorkerDispatch) {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  const sql = await database("worker");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.solution_jobs j
       SET status = 'RUNNING', worker_id = ${claims.worker_id},
           worker_profile = ${claims.worker_profile}, source_sha256 = ${claims.source_sha256},
           started_at = NOW()
      FROM tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${claims.job_id}::uuid AND j.status = 'QUEUED'
    RETURNING j.id, j.status, j.worker_id, j.worker_profile, j.started_at
  `);
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Job is not queued in this verified tenant.");
  return rows[0];
}

/** Persist the start of exactly the next eligible stage before executing it. */
export interface EnterpriseJobLeaseFence { owner: string; fencingToken: number }

export async function markEnterpriseStageStarted(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  stageNumber: number,
  lease: EnterpriseJobLeaseFence,
) {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  if (!lease?.owner || !Number.isInteger(lease.fencingToken)) throw new EnterpriseSolutionJobConflict("Valid job lease fence required for stage writes.");
  if (!Number.isInteger(stageNumber) || stageNumber < 1 || stageNumber > 21) {
    throw new TypeError("stageNumber must be an integer from 1 through 21.");
  }
  const sql = await database("worker");
  const stageName = `Stage ${stageNumber}: ${ENTERPRISE_PIPELINE_STAGES[stageNumber - 1]}`;
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    ),
    started AS (
      UPDATE solvex_enterprise.solution_job_stage_evidence s
         SET status = 'RUNNING'
        FROM tenant_context
        JOIN solvex_enterprise.solution_jobs j
          ON j.tenant_id = tenant_context.tenant_id
         AND j.id = ${claims.job_id}::uuid
         AND j.status = 'RUNNING'
         AND j.source_sha256 = ${claims.source_sha256}
         AND j.worker_id = ${claims.worker_id}
         AND j.lease_owner = ${lease.owner} AND j.lease_fencing_token = ${lease.fencingToken} AND j.lease_expires_at > NOW()
       WHERE s.tenant_id = tenant_context.tenant_id
         AND s.solution_job_id = j.id
         AND s.stage_number = ${stageNumber}
         AND s.status = 'NOT_STARTED'
         AND NOT EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_stage_evidence prior
            WHERE prior.tenant_id = s.tenant_id
              AND prior.solution_job_id = s.solution_job_id
              AND prior.stage_number < s.stage_number
              AND prior.status <> 'PASSED'
         )
       RETURNING s.stage_number, s.status
    )
    SELECT stage_number, status FROM started
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("Stage start rejected: prior stage receipts are incomplete, job is not running, or tenant context does not match.");
  }
  // Worker heartbeat (migration 0044): best-effort so a pre-migration
  // database cannot fail stage execution; the reaper falls back to
  // started_at until the column exists.
  try {
    await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
      UPDATE solvex_enterprise.solution_jobs
         SET last_heartbeat_at = NOW()
       WHERE tenant_id = ${claims.tenant_id} AND id = ${claims.job_id}::uuid
         AND status = 'RUNNING' AND worker_id = ${claims.worker_id}
    `);
  } catch { /* heartbeat column not migrated yet */ }
  return { ...rows[0], stage_name: stageName };
}

/** Persist one immutable-in-practice stage receipt; a stage can be completed only once. */
export async function recordEnterpriseStageEvidence(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  input: unknown,
  lease: EnterpriseJobLeaseFence,
) {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  if (!lease?.owner || !Number.isInteger(lease.fencingToken)) throw new EnterpriseSolutionJobConflict("Valid job lease fence required for stage writes.");
  const receiptInput = validateEnterpriseStageReceipt(input);
  if (receiptInput.sourceSha256 !== claims.source_sha256) {
    throw new EnterpriseSolutionJobUnavailable("Stage receipt source digest does not match the signed worker dispatch.");
  }
  const sql = await database("worker");
  const stageName = `Stage ${receiptInput.stageNumber}: ${ENTERPRISE_PIPELINE_STAGES[receiptInput.stageNumber - 1]}`;
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    ),
    receipt AS (
      UPDATE solvex_enterprise.solution_job_stage_evidence s
         SET status = ${receiptInput.status}, duration_ms = ${receiptInput.durationMs},
             source_sha256 = ${receiptInput.sourceSha256},
             customer_evidence = ${JSON.stringify(receiptInput.customerEvidence)}::jsonb,
             reason = ${receiptInput.reason ?? null}, recorded_at = NOW()
        FROM tenant_context
        JOIN solvex_enterprise.solution_jobs j
          ON j.tenant_id = tenant_context.tenant_id
         AND j.id = ${claims.job_id}::uuid AND j.status = 'RUNNING'
         AND j.source_sha256 = ${receiptInput.sourceSha256}
         AND j.worker_id = ${claims.worker_id}
         AND j.lease_owner = ${lease.owner} AND j.lease_fencing_token = ${lease.fencingToken} AND j.lease_expires_at > NOW()
       WHERE s.tenant_id = tenant_context.tenant_id
         AND s.solution_job_id = j.id
         AND s.stage_number = ${receiptInput.stageNumber}
         AND s.status = ${ENTERPRISE_STAGE_RECEIPT_SOURCE_STATUS}
         AND NOT EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_stage_evidence prior
            WHERE prior.tenant_id = s.tenant_id
              AND prior.solution_job_id = s.solution_job_id
              AND prior.stage_number < s.stage_number
              AND prior.status <> 'PASSED'
         )
         AND NOT EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_stage_evidence earlier
            WHERE earlier.tenant_id = s.tenant_id
              AND earlier.solution_job_id = s.solution_job_id
              AND earlier.stage_number < s.stage_number
              AND earlier.status = 'NOT_STARTED'
         )
      RETURNING s.stage_number, s.status
    ),
    job_state AS (
      UPDATE solvex_enterprise.solution_jobs j
         SET status = CASE
           WHEN (SELECT status FROM receipt) = 'FAILED' THEN 'FAILED'
           WHEN (SELECT status FROM receipt) = 'BLOCKED' THEN 'BLOCKED'
           WHEN (
             SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence all_stages
              WHERE all_stages.tenant_id = j.tenant_id
                AND all_stages.solution_job_id = j.id
                AND all_stages.status IN ('PASSED','FAILED','BLOCKED')
           ) + 1 = 21 THEN 'REVIEW_REQUIRED'
           ELSE j.status
         END,
         finished_at = CASE
           WHEN (SELECT status FROM receipt) IN ('FAILED','BLOCKED') THEN NOW()
           WHEN (
             SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence all_stages
              WHERE all_stages.tenant_id = j.tenant_id
                AND all_stages.solution_job_id = j.id
                AND all_stages.status IN ('PASSED','FAILED','BLOCKED')
           ) + 1 = 21 THEN NOW()
           ELSE j.finished_at
         END
        FROM tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${claims.job_id}::uuid AND j.status = 'RUNNING'
         AND j.worker_id = ${claims.worker_id}
         AND j.lease_owner = ${lease.owner} AND j.lease_fencing_token = ${lease.fencingToken} AND j.lease_expires_at > NOW()
         AND EXISTS (SELECT 1 FROM receipt)
      RETURNING j.status
    )
    SELECT receipt.stage_number, receipt.status AS stage_status, job_state.status AS job_status
      FROM receipt CROSS JOIN job_state
  `);
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Stage receipt rejected: job is not running, stage is already recorded, or tenant context does not match.");
  return { ...rows[0], stage_name: stageName };
}


/**
 * Control-plane only: call after the API verifies the worker response and signed dispatch.
 * Never run this inside the worker sandbox; it uses server-held database and object-store
 * credentials. The artifact store checks the exact bytes against the signed source digest,
 * then this function commits object metadata under the same tenant/job/worker boundary.
 */
export async function storeEnterpriseJobArtifact(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  content: Uint8Array,
  contentType: EnterpriseArtifactContentType,
  lease: EnterpriseJobLeaseFence,
) {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  if (!lease?.owner || !Number.isSafeInteger(lease.fencingToken) || lease.fencingToken < 1) {
    throw new EnterpriseSolutionJobConflict("A valid lease fence is required to persist the source artifact.");
  }
  const sql = await database();
  const eligible = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    )
    SELECT j.id
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${claims.job_id}::uuid
       AND j.status = 'REVIEW_REQUIRED'
       AND j.worker_id = ${claims.worker_id}
       AND j.source_sha256 = ${claims.source_sha256}
       AND j.lease_owner = ${lease.owner}
       AND j.lease_fencing_token = ${lease.fencingToken}
       AND j.lease_expires_at > NOW()
       AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id AND s.status = 'PASSED') = 21
       AND NOT EXISTS (
         SELECT 1 FROM solvex_enterprise.solution_job_artifacts a
          WHERE a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
       )
  `);
  if (eligible.length !== 1) {
    throw new EnterpriseSolutionJobConflict(
      "Artifact cannot be stored: the signed worker dispatch does not own an active job without an existing artifact.",
    );
  }

  return persistEnterpriseJobArtifact({
    dispatch,
    content,
    contentType,
    store: createS3EnterpriseArtifactStore(),
    persistMetadata: async (metadata: EnterpriseArtifactMetadata) => {
      const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${metadata.tenantId}, true)`, sql`
        WITH tenant_context AS MATERIALIZED (
          SELECT set_config('app.tenant_id', ${metadata.tenantId}, true) AS tenant_id
        ),
        locked_job AS MATERIALIZED (
          SELECT j.tenant_id, j.id
            FROM solvex_enterprise.solution_jobs j
            CROSS JOIN tenant_context
           WHERE j.tenant_id = tenant_context.tenant_id
             AND j.id = ${metadata.jobId}::uuid
             AND j.status = 'REVIEW_REQUIRED'
             AND j.worker_id = ${metadata.workerId}
             AND j.source_sha256 = ${metadata.sourceSha256}
             AND j.lease_owner = ${lease.owner}
             AND j.lease_fencing_token = ${lease.fencingToken}
             AND j.lease_expires_at > NOW()
             AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
                   WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                     AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
           FOR UPDATE OF j
        )
        INSERT INTO solvex_enterprise.solution_job_artifacts
          (id, tenant_id, solution_job_id, object_key, storage_profile,
           artifact_sha256, content_type, size_bytes, created_by)
        SELECT ${randomUUID()}::uuid, j.tenant_id, j.id, ${metadata.objectKey},
               ${metadata.storageProfile}, ${metadata.artifactSha256},
               ${metadata.contentType}, ${metadata.sizeBytes}, ${metadata.workerId}
          FROM locked_job j
        ON CONFLICT (tenant_id, solution_job_id) DO NOTHING
        RETURNING id
      `);
      return rows.length === 1;
    },
  });
}


/**
 * Persist the exact Kinetic JIT source as a separate private candidate artifact.
 * The source/problem evidence artifact remains distinct and is never used as executable input.
 */
export async function storeEnterpriseJobJitCandidate(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  content: Uint8Array,
  expectedCandidateSha256: string,
  lease: EnterpriseJobLeaseFence,
) {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  if (!lease?.owner || !Number.isSafeInteger(lease.fencingToken) || lease.fencingToken < 1) {
    throw new EnterpriseSolutionJobConflict("A valid lease fence is required to persist the JIT candidate.");
  }
  const candidateSha256 = createHash("sha256").update(content).digest("hex");
  if (content.length < 1 || content.length > 192 * 1024 ||
      !/^[a-f0-9]{64}$/.test(expectedCandidateSha256) ||
      candidateSha256 !== expectedCandidateSha256) {
    throw new EnterpriseSolutionJobConflict("JIT candidate bytes do not match the exact Kinetic artifact digest.");
  }
  const policySha256 = process.env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256?.trim().toLowerCase() ?? "";
  if (!/^[a-f0-9]{64}$/.test(policySha256)) {
    throw new EnterpriseSolutionJobUnavailable("Guest sandbox policy digest is unavailable; JIT candidate persistence is blocked.");
  }
  const sql = await database();
  const eligible = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    )
    SELECT j.id
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${claims.job_id}::uuid
       AND j.status = 'REVIEW_REQUIRED'
       AND j.worker_id = ${claims.worker_id}
       AND j.source_sha256 = ${claims.source_sha256}
       AND j.lease_owner = ${lease.owner}
       AND j.lease_fencing_token = ${lease.fencingToken}
       AND j.lease_expires_at > NOW()
       AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
             WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
               AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
       AND NOT EXISTS (
         SELECT 1 FROM solvex_enterprise.solution_job_jit_candidates c
          WHERE c.tenant_id = j.tenant_id AND c.solution_job_id = j.id
       )
  `);
  if (eligible.length !== 1) {
    throw new EnterpriseSolutionJobConflict("JIT candidate cannot be persisted outside the completed signed job and its 21 exact stage receipts.");
  }
  const metadata = await createS3EnterpriseArtifactStore().put({
    tenantId: claims.tenant_id,
    jobId: claims.job_id,
    content,
    contentType: "text/plain",
  });
  if (metadata.artifactSha256 !== candidateSha256) {
    throw new EnterpriseSolutionJobConflict("Private JIT candidate storage returned a digest mismatch.");
  }
  const candidateId = randomUUID();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
    ),
    locked_job AS MATERIALIZED (
      SELECT j.tenant_id, j.id, j.source_sha256
        FROM solvex_enterprise.solution_jobs j
        CROSS JOIN tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${claims.job_id}::uuid
         AND j.status = 'REVIEW_REQUIRED'
         AND j.worker_id = ${claims.worker_id}
         AND j.source_sha256 = ${claims.source_sha256}
         AND j.lease_owner = ${lease.owner}
         AND j.lease_fencing_token = ${lease.fencingToken}
         AND j.lease_expires_at > NOW()
         AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
               WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                 AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
         AND NOT EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_jit_candidates c
            WHERE c.tenant_id = j.tenant_id AND c.solution_job_id = j.id
         )
       FOR UPDATE OF j
    ),
    inserted AS (
      INSERT INTO solvex_enterprise.solution_job_jit_candidates
        (id, tenant_id, solution_job_id, source_sha256, candidate_sha256,
         object_key, storage_profile, content_type, artifact_format,
         runtime_policy_sha256, size_bytes, created_by)
      SELECT ${candidateId}::uuid, j.tenant_id, j.id, j.source_sha256,
             ${candidateSha256}, ${metadata.objectKey}, ${metadata.storageProfile},
             'text/plain', 'node-esm-default-function-v1', ${policySha256},
             ${metadata.sizeBytes}, ${claims.worker_id}
        FROM locked_job j
      RETURNING id
    )
    SELECT id FROM inserted
  `);
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("JIT candidate metadata was not committed under the signed job boundary.");
  }
  return {
    candidateId,
    candidateSha256,
    sourceSha256: claims.source_sha256,
    objectKey: metadata.objectKey,
    storageProfile: metadata.storageProfile,
    runtimePolicySha256: policySha256,
    sizeBytes: metadata.sizeBytes,
  };
}

/**
 * Fetches the exact immutable solution bytes for independent inspection.
 * A metadata-only bundle is not a verification input: the verifier must receive
 * these bytes and recompute the digest itself before evaluating the solution.
 */
export function assertEnterpriseSourceArtifactMatches(
  bytes: Uint8Array,
  expected: { sourceSha256: string; artifactSha256: string; sizeBytes: number },
): string {
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== expected.sizeBytes ||
      actualSha256 !== expected.sourceSha256 ||
      actualSha256 !== expected.artifactSha256) {
    throw new EnterpriseSolutionJobConflict(
      "Independent verification blocked: retrieved solution bytes do not match the tenant/job source digest and stored artifact metadata.",
    );
  }
  return actualSha256;
}

export async function getEnterpriseSourceArtifactForVerifier(
  principal: { tenantId: string },
  jobId: string,
) {
  const { bundle, evidenceBundleSha256 } = await getEnterpriseEvidenceBundleForVerifier(principal, jobId);
  const artifact = bundle.artifact;
  const bytes = await createS3EnterpriseArtifactStore().get({
    tenantId: bundle.tenant_id,
    objectKey: artifact.object_key,
    expectedSha256: artifact.artifact_sha256,
  });
  const actualSha256 = assertEnterpriseSourceArtifactMatches(bytes, {
    sourceSha256: bundle.source_sha256,
    artifactSha256: artifact.artifact_sha256,
    sizeBytes: artifact.size_bytes,
  });
  const jitCandidate = bundle.jit_candidate;
  if (jitCandidate.content_type !== "text/plain" ||
      jitCandidate.artifact_format !== "node-esm-default-function-v1" ||
      !/^[a-f0-9]{64}$/.test(jitCandidate.runtime_policy_sha256)) {
    throw new EnterpriseSolutionJobConflict("Stage 5 candidate metadata is not an approved executable artifact format.");
  }
  const jitCandidateBytes = await createS3EnterpriseArtifactStore().get({
    tenantId: bundle.tenant_id,
    objectKey: jitCandidate.object_key,
    expectedSha256: jitCandidate.artifact_sha256,
  });
  const actualCandidateSha256 = createHash("sha256").update(jitCandidateBytes).digest("hex");
  if (jitCandidateBytes.length !== jitCandidate.size_bytes ||
      actualCandidateSha256 !== jitCandidate.artifact_sha256 ||
      bundle.customer_test.artifact_sha256 !== actualCandidateSha256 ||
      bundle.customer_test.candidate_id !== jitCandidate.candidate_id) {
    throw new EnterpriseSolutionJobConflict("Stage 5 candidate bytes do not match the exact artifact tested in Stage 4.");
  }
  return {
    bundle,
    evidenceBundleSha256,
    sourceArtifact: bytes,
    sourceSha256: actualSha256,
    sourceSizeBytes: bytes.length,
    jitCandidate: jitCandidateBytes,
    jitCandidateSha256: actualCandidateSha256,
    jitCandidateSizeBytes: jitCandidateBytes.length,
    verificationInputComplete: true as const,
  };
}


/**
 * A scored job is not deliverable until its exact JIT candidate is durably linked.
 * Keep the 21 passed stage receipts intact, but fail the job closed if artifact
 * persistence did not produce a candidate row.
 */
export async function blockEnterpriseSolutionJobArtifactPersistence(input: {
  tenantId: string;
  jobId: string;
}): Promise<boolean> {
  const sql = await database("runtime");
  const rows = await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`,
    sql`
      UPDATE solvex_enterprise.solution_jobs j
         SET status = 'BLOCKED',
             finished_at = NOW()
       WHERE j.tenant_id = ${input.tenantId}
         AND j.id = ${input.jobId}::uuid
         AND j.status = 'REVIEW_REQUIRED'
         AND j.source_sha256 IS NOT NULL
         AND (
           SELECT count(*)
             FROM solvex_enterprise.solution_job_stage_evidence s
            WHERE s.tenant_id = j.tenant_id
              AND s.solution_job_id = j.id
              AND s.status = 'PASSED'
              AND s.source_sha256 = j.source_sha256
         ) = 21
         AND NOT EXISTS (
           SELECT 1
             FROM solvex_enterprise.solution_job_jit_candidates c
            WHERE c.tenant_id = j.tenant_id
              AND c.solution_job_id = j.id
         )
      RETURNING j.id
    `,
  );
  return rows.length === 1;
}

/** Tenant-scoped signed independent attestation for a job, or null.
 * Runtime scope only: the worker credential has no grant on verifications,
 * and Stage 22 upgrades after attestation happen in the control plane. */
export async function getEnterpriseVerifierAttestationForJob(
  principal: { tenantId: string },
  jobId: string,
): Promise<{ id: string; verdict: string; source_sha256: string; verifier_id: string } | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) return null;
  const sql = await database("runtime");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT v.id, v.verdict, v.source_sha256, v.verifier_id
      FROM solvex_enterprise.solution_job_verifications v
      CROSS JOIN tenant_context
      JOIN solvex_enterprise.solution_jobs j
        ON j.tenant_id = v.tenant_id AND j.id = v.solution_job_id
       AND j.source_sha256 = v.source_sha256
     WHERE v.tenant_id = tenant_context.tenant_id
       AND v.solution_job_id = ${jobId}::uuid
       AND v.verdict = 'VERIFIED'
       AND v.verifier_id <> j.worker_id
     LIMIT 1
  `);
  const row = rows[0] as Record<string, unknown> | undefined;
  return row ? {
    id: String(row.id), verdict: String(row.verdict),
    source_sha256: String(row.source_sha256), verifier_id: String(row.verifier_id),
  } : null;
}

/** Pure stale predicate for the RUNNING-job reaper (Phase 4 lease wiring). */
export function isStaleRunningJob(input: {
  status: string;
  startedAt: string | Date | null | undefined;
  lastHeartbeatAt?: string | Date | null | undefined;
  nowMs: number;
  staleAfterSeconds: number;
}): boolean {
  if (input.status !== "RUNNING") return false;
  const heartbeat = input.lastHeartbeatAt ? new Date(input.lastHeartbeatAt).getTime() : NaN;
  const started = input.startedAt ? new Date(input.startedAt).getTime() : NaN;
  const last = Number.isFinite(heartbeat) ? heartbeat : started;
  if (!Number.isFinite(last)) return false;
  return input.nowMs - last > input.staleAfterSeconds * 1000;
}

/**
 * Fail-closed reaper: a RUNNING job whose worker heartbeat (migration 0044)
 * or start time is older than the lease window is moved to BLOCKED so it
 * cannot sit RUNNING forever after a worker crash. Never marks work passed,
 * never deletes receipts. Tenant-scoped, reviewer-invoked.
 */
export async function reapStaleEnterpriseSolutionJob(input: {
  tenantId: string;
  jobId: string;
  staleAfterSeconds?: number;
}): Promise<{ reaped: boolean; status: string | null }> {
  const staleAfterSeconds = Math.min(86_400, Math.max(300, Math.floor(input.staleAfterSeconds ?? 1800)));
  const sql = await database("runtime");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.solution_jobs j
       SET status = 'BLOCKED', finished_at = NOW()
      FROM tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${input.jobId}::uuid
       AND j.status = 'RUNNING'
       AND COALESCE(j.last_heartbeat_at, j.started_at) < NOW() - make_interval(secs => ${staleAfterSeconds})
    RETURNING j.id, j.status
  `);
  return rows.length === 1
    ? { reaped: true, status: String((rows[0] as Record<string, unknown>).status) }
    : { reaped: false, status: null };
}

/** Lease acquire (0045). Owner is per-execution (workerId:executionId).
 * Throws on DB error (fail closed); null only on contention/not-running. */
export async function acquireEnterpriseJobLease(
  dispatch: VerifiedEnterpriseWorkerDispatch, owner: string, ttlSeconds = 300,
): Promise<number | null> {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  const sql = await database("worker");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    UPDATE solvex_enterprise.solution_jobs
       SET lease_owner = ${owner},
           lease_expires_at = NOW() + make_interval(secs => ${ttlSeconds}),
           lease_fencing_token = lease_fencing_token + 1,
           last_heartbeat_at = NOW()
     WHERE tenant_id = ${claims.tenant_id} AND id = ${claims.job_id}::uuid
       AND status = 'RUNNING' AND worker_id = ${claims.worker_id}
       AND (lease_owner IS NULL OR lease_owner = ${owner}
            OR lease_expires_at IS NULL OR lease_expires_at < NOW())
    RETURNING lease_fencing_token`);
  return rows.length === 1 ? Number((rows[0] as Record<string, unknown>).lease_fencing_token) : null;
}

/** Heartbeat renew; false = fencing lost (stale worker must stop).
 * Terminal REVIEW_REQUIRED with same owner/token is completion, not loss. */
export async function renewEnterpriseJobLease(
  dispatch: VerifiedEnterpriseWorkerDispatch, owner: string, fencingToken: number, ttlSeconds = 300,
): Promise<boolean> {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  const sql = await database("worker");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    UPDATE solvex_enterprise.solution_jobs
       SET lease_expires_at = NOW() + make_interval(secs => ${ttlSeconds}),
           last_heartbeat_at = NOW()
     WHERE tenant_id = ${claims.tenant_id} AND id = ${claims.job_id}::uuid
       AND status IN ('RUNNING','REVIEW_REQUIRED') AND lease_owner = ${owner}
       AND lease_fencing_token = ${fencingToken}
       AND (status <> 'RUNNING' OR lease_expires_at > NOW())
    RETURNING id`);
  return rows.length === 1;
}

/** Fence check before consequential terminal writes (Stage 22/artifacts). */
/** Read the authoritative active fence for a completed job in the control plane. */
export async function getCurrentEnterpriseJobLeaseFence(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  expectedFence?: EnterpriseJobLeaseFence,
): Promise<EnterpriseJobLeaseFence | null> {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  if (expectedFence !== undefined && (!expectedFence.owner || !Number.isSafeInteger(expectedFence.fencingToken) || expectedFence.fencingToken < 1)) {
    return null;
  }
  const sql = await database("runtime");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    SELECT lease_owner, lease_fencing_token
      FROM solvex_enterprise.solution_jobs
     WHERE tenant_id = ${claims.tenant_id}
       AND id = ${claims.job_id}::uuid
       AND worker_id = ${claims.worker_id}
       AND source_sha256 = ${claims.source_sha256}
       AND status = 'REVIEW_REQUIRED'
       AND lease_owner IS NOT NULL
       AND lease_fencing_token > 0
       AND lease_expires_at > NOW()
       AND (${expectedFence === undefined} OR (
         lease_owner = ${expectedFence?.owner ?? ""}
         AND lease_fencing_token = ${expectedFence?.fencingToken ?? -1}
       ))
     LIMIT 1
  `);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row || typeof row.lease_owner !== "string") return null;
  const fencingToken = Number(row.lease_fencing_token);
  if (!Number.isSafeInteger(fencingToken) || fencingToken < 1) return null;
  return { owner: row.lease_owner, fencingToken };
}

export async function assertEnterpriseJobLeaseCurrent(
  dispatch: VerifiedEnterpriseWorkerDispatch, lease: EnterpriseJobLeaseFence,
): Promise<void> {
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  const sql = await database("worker");
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`, sql`
    SELECT id FROM solvex_enterprise.solution_jobs
     WHERE tenant_id = ${claims.tenant_id} AND id = ${claims.job_id}::uuid
       AND lease_owner = ${lease.owner} AND lease_fencing_token = ${lease.fencingToken}
       AND lease_expires_at > NOW()
       AND status IN ('RUNNING','REVIEW_REQUIRED','BLOCKED','FAILED')`);
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Job lease lost; stale worker must not persist consequential writes.");
}

/** Cross-tenant reaper via 0045 SECURITY DEFINER fn. Degraded pre-migration. */
export async function reapExpiredEnterpriseSolutionJobs(limit = 50):
  Promise<Array<{ tenantId: string; jobId: string }>> {
  const sql = await database("runtime");
  const rows = await sql`SELECT tenant_id, job_id FROM solvex_enterprise.reap_expired_solution_jobs(${limit})`;
  return (rows as Array<Record<string, unknown>>).map(r => ({
    tenantId: String(r.tenant_id), jobId: String(r.job_id) }));
}

export async function listStage22ReconcileCandidates(limit = 50):
  Promise<Array<{ tenantId: string; jobId: string }>> {
  const sql = await database("runtime");
  const rows = await sql`SELECT tenant_id, job_id FROM solvex_enterprise.list_stage22_reconcile_candidates(${limit})`;
  return (rows as Array<Record<string, unknown>>).map(r => ({
    tenantId: String(r.tenant_id), jobId: String(r.job_id) }));
}

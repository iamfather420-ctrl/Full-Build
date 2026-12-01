import { randomUUID } from "node:crypto";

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
  "Independent First-Party Oracle Attestation",
  "Bitrot & Replay Divergence Validation",
  "Defensible Pricing Formula v1.4 Execution",
  "Redacted Customer Evidence Generation",
  "Cryptographic SHA-256 Merkle Ledger Append",
  "Multi-Tenant Partition Key Verification",
  "Atomic Checkpoint & Reversibility Guarantee",
  "Sovereign Marketplace Offer Sealing",
] as const;

export type EnterpriseReviewDecision = "ACCEPT_FOR_ANALYSIS" | "RETURN_FOR_REVISION" | "CLOSE";
export type EnterpriseSolutionReviewDecision = "ACCEPT_FOR_CUSTOMER_REVIEW" | "REJECT";
export type EnterpriseStageStatus = "PASSED" | "FAILED" | "BLOCKED";
export type EnterpriseJobStatus = "QUEUED" | "RUNNING" | "BLOCKED" | "FAILED" | "REVIEW_REQUIRED" | "HUMAN_REVIEW_ACCEPTED" | "HUMAN_REVIEW_REJECTED";

export class EnterpriseSolutionJobConflict extends Error {
  constructor(message: string) { super(message); this.name = "EnterpriseSolutionJobConflict"; }
}

export class EnterpriseSolutionJobUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "EnterpriseSolutionJobUnavailable"; }
}

async function database() {
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  if (!url) throw new EnterpriseSolutionJobUnavailable("Enterprise database credential is unavailable.");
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
  const rows = await sql`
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
  `;
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Problem is not available for this review decision in the verified tenant.");
  return { ...rows[0], problem_status: nextStatus };
}

/** Creates a queued job only when an ACCEPT_FOR_ANALYSIS review exists for this tenant/problem. */
export async function createEnterpriseSolutionJob(
  principal: { tenantId: string; userId: string },
  problemId: string,
) {
  const sql = await database();
  const jobId = randomUUID();
  const stages = ENTERPRISE_PIPELINE_STAGES.map((stageName, index) => ({ stage_number: index + 1, stage_name: `Stage ${index + 1}: ${stageName}` }));
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    ),
    authorization AS MATERIALIZED (
      SELECT p.id AS problem_id, p.tenant_id, r.id AS review_id
        FROM solvex_enterprise.problem_submissions p
        JOIN solvex_enterprise.problem_reviews r
          ON r.tenant_id = p.tenant_id AND r.problem_id = p.id
        CROSS JOIN tenant_context
       WHERE p.tenant_id = tenant_context.tenant_id
         AND p.id = ${problemId}::uuid
         AND p.status = 'QUEUED'
         AND r.decision = 'ACCEPT_FOR_ANALYSIS'
       ORDER BY r.created_at DESC
       LIMIT 1
    ),
    new_job AS (
      INSERT INTO solvex_enterprise.solution_jobs
        (id, tenant_id, problem_id, authorization_review_id, created_by, status)
      SELECT ${jobId}::uuid, authorization.tenant_id, authorization.problem_id,
             authorization.review_id, ${principal.userId}, 'QUEUED'
        FROM authorization
      ON CONFLICT (tenant_id, problem_id) DO NOTHING
      RETURNING id, tenant_id, problem_id, status, created_at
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
    SELECT new_job.id, new_job.tenant_id, new_job.problem_id, new_job.status,
           new_job.created_at, (SELECT count(*) FROM stage_rows)::integer AS initialized_stages
      FROM new_job
  `;
  if (rows.length !== 1) {
    throw new EnterpriseSolutionJobConflict("No accepted problem authorization exists, or a solution job already exists for this problem.");
  }
  return rows[0];
}

export async function getEnterpriseSolutionJob(principal: { tenantId: string }, jobId: string) {
  const sql = await database();
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id, j.problem_id, j.status, j.created_by, j.worker_id, j.worker_profile,
           j.source_sha256, j.created_at, j.started_at, j.finished_at,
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
     WHERE j.tenant_id = tenant_context.tenant_id AND j.id = ${jobId}::uuid
     GROUP BY j.id
  `;
  return rows[0] ?? null;
}

/** Load the tenant-scoped problem bound to a job. Other tenants see no row. */
export async function loadEnterpriseWorkItem(principal: { tenantId: string }, jobId: string) {
  const sql = await database();
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT j.id AS job_id, j.status AS job_status, j.worker_id, j.source_sha256,
           p.id AS problem_id, p.title, p.description, p.industry, p.constraints,
           COALESCE(jsonb_agg(jsonb_build_object(
             'stage_number', s.stage_number,
             'status', s.status
           ) ORDER BY s.stage_number) FILTER (WHERE s.id IS NOT NULL), '[]'::jsonb) AS stages
      FROM solvex_enterprise.solution_jobs j
      JOIN solvex_enterprise.problem_submissions p
        ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
      CROSS JOIN tenant_context
      LEFT JOIN solvex_enterprise.solution_job_stage_evidence s
        ON s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
     GROUP BY j.id, p.id
  `;
  return rows[0] ?? null;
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
  const rows = await sql`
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
                 AND s.status = 'PASSED') = 21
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
  `;
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Solution job is not eligible for final human review in this tenant; all 21 stages must be PASSED.");
  return { ...rows[0], job_status: nextStatus };
}

/**
 * Worker-side state transition. This is deliberately not exposed as a public HTTP
 * route: only a separately authenticated enterprise worker may call it. The
 * current legacy SolutionPipeline is not a valid executor because it writes to
 * TENANT_SOVEREIGN_ROOT and mutates global marketplace state.
 */
export async function startEnterpriseSolutionJob(
  principal: { tenantId: string },
  jobId: string,
  worker: { workerId: string; imageDigest: string; sourceSha256: string; tenantIsolationVerified: true; sideEffectsDisabled: true },
) {
  if (!worker || typeof worker.workerId !== "string" || !worker.workerId.trim() ||
      typeof worker.imageDigest !== "string" || !/^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i.test(worker.imageDigest) ||
      typeof worker.sourceSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(worker.sourceSha256) ||
      worker.tenantIsolationVerified !== true || worker.sideEffectsDisabled !== true) {
    throw new EnterpriseSolutionJobUnavailable("A verified tenant-isolated, side-effect-disabled worker is required.");
  }
  const sql = await database();
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.solution_jobs j
       SET status = 'RUNNING', worker_id = ${worker.workerId},
           worker_profile = ${worker.imageDigest}, source_sha256 = ${worker.sourceSha256.toLowerCase()},
           started_at = NOW()
      FROM tenant_context
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid AND j.status = 'QUEUED'
    RETURNING j.id, j.status, j.worker_id, j.worker_profile, j.started_at
  `;
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Job is not queued in this verified tenant.");
  return rows[0];
}

/** Persist one immutable-in-practice stage receipt; a stage can be completed only once. */
export async function recordEnterpriseStageEvidence(
  principal: { tenantId: string },
  jobId: string,
  input: unknown,
  workerId: string,
) {
  const receiptInput = validateEnterpriseStageReceipt(input);
  if (typeof workerId !== "string" || !workerId.trim()) throw new EnterpriseSolutionJobUnavailable("Authenticated worker identity is required.");
  const sql = await database();
  const stageName = `Stage ${receiptInput.stageNumber}: ${ENTERPRISE_PIPELINE_STAGES[receiptInput.stageNumber - 1]}`;
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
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
         AND j.id = ${jobId}::uuid AND j.status = 'RUNNING'
         AND j.source_sha256 = ${receiptInput.sourceSha256}
         AND j.worker_id = ${workerId}
       WHERE s.tenant_id = tenant_context.tenant_id
         AND s.solution_job_id = j.id
         AND s.stage_number = ${receiptInput.stageNumber}
         AND s.status = 'NOT_STARTED'
      RETURNING s.stage_number, s.status
    ),
    job_state AS (
      UPDATE solvex_enterprise.solution_jobs j
         SET status = CASE
           WHEN (
             SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence all_stages
              WHERE all_stages.tenant_id = j.tenant_id
                AND all_stages.solution_job_id = j.id
                AND all_stages.status <> 'NOT_STARTED'
           ) + 1 = 21 THEN
             CASE
               WHEN (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence all_stages
                      WHERE all_stages.tenant_id = j.tenant_id
                        AND all_stages.solution_job_id = j.id
                        AND all_stages.status = 'FAILED')
                    + CASE WHEN (SELECT status FROM receipt) = 'FAILED' THEN 1 ELSE 0 END > 0
                 THEN 'FAILED'
               WHEN (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence all_stages
                      WHERE all_stages.tenant_id = j.tenant_id
                        AND all_stages.solution_job_id = j.id
                        AND all_stages.status = 'BLOCKED')
                    + CASE WHEN (SELECT status FROM receipt) = 'BLOCKED' THEN 1 ELSE 0 END > 0
                 THEN 'BLOCKED'
               ELSE 'REVIEW_REQUIRED'
             END
           ELSE j.status
         END,
         finished_at = CASE
           WHEN (
             SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence all_stages
              WHERE all_stages.tenant_id = j.tenant_id
                AND all_stages.solution_job_id = j.id
                AND all_stages.status <> 'NOT_STARTED'
           ) + 1 = 21 THEN NOW()
           ELSE j.finished_at
         END
        FROM tenant_context
       WHERE j.tenant_id = tenant_context.tenant_id
         AND j.id = ${jobId}::uuid
         AND EXISTS (SELECT 1 FROM receipt)
      RETURNING j.status
    )
    SELECT receipt.stage_number, receipt.status AS stage_status, job_state.status AS job_status
      FROM receipt CROSS JOIN job_state
  `;
  if (rows.length !== 1) throw new EnterpriseSolutionJobConflict("Stage receipt rejected: job is not running, stage is already recorded, or tenant context does not match.");
  return { ...rows[0], stage_name: stageName };
}

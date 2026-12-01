import { timingSafeEqual } from "node:crypto";
import { runEnterpriseAnalysis } from "./pipeline";
import {
  EnterpriseSolutionJobConflict,
  EnterpriseSolutionJobUnavailable,
  getEnterpriseSolutionJob,
  loadEnterpriseWorkItem,
  recordEnterpriseStageEvidence,
  startEnterpriseSolutionJob,
} from "./solution-jobs";

const AUTHORITY_FIELDS = ["tenant_id", "tenantId", "role", "imageDigest", "sourceSha256", "workerId", "worker_id"] as const;

export function enterpriseWorkerConfigured(): boolean {
  return workerProfile() !== null && workerKey() !== null;
}

function workerKey(): string | null {
  const key = process.env.SOLVEX_ENTERPRISE_WORKER_KEY ?? "";
  if (key.length < 32) return null;
  return key;
}

export function authorizeEnterpriseWorker(received: string | undefined): boolean {
  const expected = workerKey();
  if (!received || !expected || received.length !== expected.length) return false;
  const actualBytes = Buffer.from(received, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  if (actualBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(actualBytes, expectedBytes);
}

export function workerAuthorityBodyRejected(body: unknown): boolean {
  if (body === undefined || body === null) return false;
  if (typeof body !== "object" || Array.isArray(body)) return true;
  return AUTHORITY_FIELDS.some(field => Object.prototype.hasOwnProperty.call(body, field));
}

function workerProfile(): { workerId: string; imageDigest: string; sourceSha256: string } | null {
  const workerId = (process.env.SOLVEX_ENTERPRISE_WORKER_ID ?? "").trim();
  const imageDigest = process.env.SOLVEX_ENTERPRISE_WORKER_IMAGE ?? "";
  const sourceSha256 = (process.env.SOLVEX_ENTERPRISE_WORKER_SOURCE_SHA256 ?? "").toLowerCase();
  if (!workerId || workerId.length > 200) return null;
  if (!/^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i.test(imageDigest)) return null;
  if (!/^[a-f0-9]{64}$/.test(sourceSha256)) return null;
  return { workerId, imageDigest, sourceSha256 };
}

function asConstraints(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/**
 * Run one queued job inside the tenant selected by the worker.
 * The image digest and source pin come from the process environment, never
 * from the request. The legacy pipeline is not invoked.
 */
export async function dispatchEnterpriseSolutionJob(tenantId: string, jobId: string) {
  const profile = workerProfile();
  if (!profile) throw new EnterpriseSolutionJobUnavailable("Enterprise worker profile is not configured.");
  const work = await loadEnterpriseWorkItem({ tenantId }, jobId);
  if (!work) throw new EnterpriseSolutionJobConflict("Solution job is not visible in this tenant.");

  const recorded = Array.isArray(work.stages) ? work.stages as Array<Record<string, unknown>> : [];
  const unfinished = recorded.filter(stage => stage.status === "NOT_STARTED");
  const started = recorded.some(stage => stage.status !== "NOT_STARTED");
  const sameWorker = work.job_status === "RUNNING" && work.worker_id === profile.workerId;

  if (work.job_status === "QUEUED") {
    await startEnterpriseSolutionJob({ tenantId }, jobId, {
      workerId: profile.workerId,
      imageDigest: profile.imageDigest,
      sourceSha256: profile.sourceSha256,
      tenantIsolationVerified: true,
      sideEffectsDisabled: true,
    });
  } else if (!sameWorker) {
    throw new EnterpriseSolutionJobConflict("Solution job is not queued for this configured worker.");
  }

  const receiptHash = String(work.source_sha256 || profile.sourceSha256);
  try {
    if (started) {
      for (const stage of unfinished) {
        await recordEnterpriseStageEvidence({ tenantId }, jobId, {
          stageNumber: Number(stage.stage_number),
          status: "BLOCKED",
          durationMs: 0,
          sourceSha256: receiptHash,
          customerEvidence: { interrupted: true, replayed: false },
          reason: "Interrupted worker run was not replayed. Remaining stages were fail-closed.",
        }, profile.workerId);
      }
    } else {
      const analysis = await runEnterpriseAnalysis({
        tenantId,
        problemId: String(work.problem_id),
        title: String(work.title),
        description: String(work.description),
        industry: String(work.industry),
        constraints: asConstraints(work.constraints),
      });
      for (const stage of analysis.stages) {
        await recordEnterpriseStageEvidence({ tenantId }, jobId, {
          stageNumber: stage.stageNumber,
          status: stage.status,
          durationMs: stage.durationMs,
          sourceSha256: receiptHash,
          customerEvidence: stage.customerEvidence,
          reason: stage.reason,
        }, profile.workerId);
      }
    }
  } catch (error) {
    const current = await loadEnterpriseWorkItem({ tenantId }, jobId);
    const remaining = Array.isArray(current?.stages)
      ? (current.stages as Array<Record<string, unknown>>).filter(stage => stage.status === "NOT_STARTED")
      : [];
    for (const stage of remaining) {
      await recordEnterpriseStageEvidence({ tenantId }, jobId, {
        stageNumber: Number(stage.stage_number),
        status: "BLOCKED",
        durationMs: 0,
        sourceSha256: receiptHash,
        customerEvidence: { interrupted: true, replayed: false },
        reason: "Worker recording failed closed before this stage was stored.",
      }, profile.workerId);
    }
    throw error;
  }

  const job = await getEnterpriseSolutionJob({ tenantId }, jobId);
  return {
    state: "SOLUTION_JOB_SCORED",
    publication_authorized: false,
    marketplace_authorized: false,
    business_claim_proven: false,
    legacy_pipeline_invoked: false,
    job,
  };
}

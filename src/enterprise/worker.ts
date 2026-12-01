import {
  createNeonEnterpriseWorkerReplayStore,
  EnterpriseWorkerDispatchRejected,
  verifyEnterpriseWorkerDispatch,
  type EnterpriseWorkerDispatchTrust,
  type VerifiedEnterpriseWorkerDispatch,
} from "./worker-boundary.js";
import { runEnterpriseAnalysis, type EnterpriseAnalysisStage } from "./pipeline.js";
import {
  EnterpriseSolutionJobConflict,
  EnterpriseSolutionJobUnavailable,
  getEnterpriseSolutionJob,
  loadEnterpriseWorkItem,
  recordEnterpriseStageEvidence,
  startEnterpriseSolutionJob,
} from "./solution-jobs.js";

const AUTHORITY_FIELDS = ["tenant_id", "tenantId", "role", "imageDigest", "sourceSha256", "workerId", "worker_id", "worker_profile", "sandbox_policy_sha256"] as const;

export function workerAuthorityBodyRejected(body: unknown): boolean {
  if (body === undefined || body === null) return false;
  if (typeof body !== "object" || Array.isArray(body)) return true;
  return AUTHORITY_FIELDS.some(field => Object.prototype.hasOwnProperty.call(body, field));
}

function trustConfig(): Omit<EnterpriseWorkerDispatchTrust, "replayStore"> | null {
  const issuer = process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER ?? "";
  const audience = process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE ?? "";
  const sandboxPolicySha256 = (process.env.SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256 ?? "").toLowerCase();
  const allowedWorkerProfiles = (process.env.SOLVEX_ENTERPRISE_WORKER_ALLOWED_PROFILES ?? "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);
  const encodedKeys = process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS ?? "";
  if (!issuer || !audience || !/^[a-f0-9]{64}$/.test(sandboxPolicySha256) || allowedWorkerProfiles.length === 0 || !encodedKeys) {
    return null;
  }
  let publicKeys: unknown;
  try {
    publicKeys = JSON.parse(encodedKeys);
  } catch {
    return null;
  }
  if (!publicKeys || typeof publicKeys !== "object" || Array.isArray(publicKeys)) return null;
  const entries = Object.entries(publicKeys as Record<string, unknown>);
  if (entries.length === 0 || entries.some(([, value]) => typeof value !== "string" || !value.includes("BEGIN PUBLIC KEY"))) {
    return null;
  }
  return {
    issuer,
    audience,
    publicKeys: publicKeys as Record<string, string>,
    allowedWorkerProfiles,
    sandboxPolicySha256,
  };
}

export function enterpriseWorkerConfigured(): boolean {
  return trustConfig() !== null && Boolean(process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL);
}

/** Persist only the passing prefix and the first non-passing stage. Later stages are not recorded. */
export function stagesToPersist(stages: readonly EnterpriseAnalysisStage[]): EnterpriseAnalysisStage[] {
  const persisted: EnterpriseAnalysisStage[] = [];
  for (const stage of stages) {
    persisted.push(stage);
    if (stage.status !== "PASSED") break;
  }
  return persisted;
}

export async function authorizeEnterpriseDispatch(token: string): Promise<VerifiedEnterpriseWorkerDispatch> {
  const trust = trustConfig();
  if (!trust || !process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL) {
    throw new EnterpriseSolutionJobUnavailable("Enterprise worker dispatch trust is not configured.");
  }
  const replayStore = await createNeonEnterpriseWorkerReplayStore();
  return verifyEnterpriseWorkerDispatch(token, { ...trust, replayStore });
}

function asConstraints(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/**
 * Score one queued job using only the signed dispatch.
 * This is not an independent verifier and it does not authorize publication.
 */
export async function dispatchEnterpriseSolutionJob(dispatch: VerifiedEnterpriseWorkerDispatch) {
  const work = await loadEnterpriseWorkItem({ tenantId: dispatch.claims.tenant_id }, dispatch.claims.job_id);
  if (!work || String(work.job_id) !== dispatch.claims.job_id) {
    throw new EnterpriseSolutionJobConflict("Solution job is not visible for the signed tenant and job.");
  }
  if (work.job_status !== "QUEUED") {
    throw new EnterpriseSolutionJobConflict("Solution job is not queued for the signed worker dispatch.");
  }
  await startEnterpriseSolutionJob(dispatch);
  const analysis = await runEnterpriseAnalysis({
    tenantId: dispatch.claims.tenant_id,
    problemId: String(work.problem_id),
    title: String(work.title),
    description: String(work.description),
    industry: String(work.industry),
    constraints: asConstraints(work.constraints),
  });
  for (const stage of stagesToPersist(analysis.stages)) {
    await recordEnterpriseStageEvidence(dispatch, {
      stageNumber: stage.stageNumber,
      status: stage.status,
      durationMs: stage.durationMs,
      sourceSha256: dispatch.claims.source_sha256,
      customerEvidence: stage.customerEvidence,
      reason: stage.reason,
    });
  }
  const job = await getEnterpriseSolutionJob({ tenantId: dispatch.claims.tenant_id }, dispatch.claims.job_id);
  return {
    state: "SOLUTION_JOB_SCORED",
    publication_authorized: false,
    marketplace_authorized: false,
    payments_enabled: false,
    business_claim_proven: false,
    independent_verification: "NOT_PERFORMED",
    legacy_pipeline_invoked: false,
    job,
  };
}

export { EnterpriseWorkerDispatchRejected };

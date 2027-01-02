import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSolvexAndroidSoftwareProject } from "../../artifacts/api-server/src/lib/solution-project-generator.js";
import { loadEnterpriseProblemSupportingDocumentsForWorker } from "./problem-document-persistence.js";
import { extractEnterpriseProblemDocument } from "./document-extraction.js";
import { extractSoftwareArtifactWorkerCandidate } from "./software-artifact-result.js";
import { persistEnterpriseSoftwareArtifactCandidate } from "./software-artifact-persistence.js";
import { buildSoftwareArtifactCandidate } from "./software-artifact-builder.js";
import { buildTypedSoftwareArtifact, type TypedSoftwareBuildRequest } from "./software-production-adapters.js";
import {
  createNeonEnterpriseWorkerReplayStore,
  EnterpriseWorkerDispatchRejected,
  verifyEnterpriseWorkerDispatch,
  type EnterpriseWorkerDispatchTrust,
  type VerifiedEnterpriseWorkerDispatch,
} from "./worker-boundary.js";
import { enterpriseCanonicalProblemSha256, runEnterpriseAnalysis, type EnterpriseAnalysisStage } from "./pipeline.js";
import { runStage6SandboxDetailed } from "./stage6-sandbox.js";
import { runStage22, engineeringSpecToUniversalProblem, type Stage22Result } from "./stage22-product.js";
import {
  getStage22ProductForJob,
  persistStage22Product,
  recordStage22Blocked,
  type Stage22DatabaseScope,
} from "./stage22-persistence.js";
import {
  deriveStage22Eligibility,
  projectStage22ProductFields,
  STAGE22_PRODUCT_FIELDS_ABSENT,
  type Stage22ProductFields,
} from "./stage22-wiring.js";
import { extractEngineeringSpecFromText } from "./problem-intake-extraction.js";
import { validateEnterpriseEngineeringSpec } from "./persistence.js";
import { runKineticEnterpriseCandidate, KineticEnterpriseBridgeUnavailable } from "./kinetic-bridge.js";
import {
  EnterpriseSolutionJobConflict,
  EnterpriseSolutionJobUnavailable,
  getEnterpriseSolutionJob,
  loadEnterpriseWorkItem,
  recordEnterpriseStageEvidence,
  markEnterpriseStageStarted,
  startEnterpriseSolutionJob,
  serializeEnterpriseSourceArtifact,
  storeEnterpriseJobArtifact,
  storeEnterpriseJobJitCandidate,
  createEnterpriseCompletedJobDispatchConfirmationStore,
  blockEnterpriseSolutionJobArtifactPersistence,
  getEnterpriseVerifierAttestationForJob,
  acquireEnterpriseJobLease,
  renewEnterpriseJobLease,
  reapExpiredEnterpriseSolutionJobs,
  listStage22ReconcileCandidates,
  assertEnterpriseJobLeaseCurrent,
  getCurrentEnterpriseJobLeaseFence,
  type EnterpriseJobLeaseFence,
} from "./solution-jobs.js";
import { startJobHeartbeat } from "./job-lease.js";

/** Kinetic accepts categories up to 80 characters. Industry labels are descriptive metadata,
 * so remove the common field prefix and bound the value without altering the source problem.
 */
export function normalizeKineticCategory(value: unknown): string {
  const normalized = (typeof value === "string" ? value : "")
    .trim()
    .replace(/^industry\s*:\s*/i, "")
    .replace(/\s+/g, " ");
  if (!normalized) return "business";
  if (normalized.length <= 80) return normalized;
  const bounded = normalized.slice(0, 80);
  const boundary = bounded.lastIndexOf(" ");
  return (boundary > 0 ? bounded.slice(0, boundary) : bounded).trim() || "business";
}

function safeWorkerFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "unknown");
  return message
    .replace(/Bearer\s+[^\s"'<>]+/gi, "Bearer [REDACTED]")
    .replace(/(?:postgres(?:ql)?:\/\/)[^\s"'<>]+/gi, "[DATABASE_URL_REDACTED]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[URL_REDACTED]")
    .replace(/(token|secret|password|api[_-]?key)=[^&\s]+/gi, "$1=[REDACTED]")
    .replace(/[\r\n\0]/g, " ")
    .slice(0, 240);
}
function safeSupportingFilename(value: string): string {
  return value.replace(/[\r\n\0]/g, "_")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED]")
    .slice(0, 180);
}

function supportingDocumentReceipt(documents: Awaited<ReturnType<typeof loadEnterpriseProblemSupportingDocumentsForWorker>>, input: {
  problemId: string; jobId: string; includedIds: ReadonlySet<string>;
}) {
  return documents.map(document => ({
    document_id: document.id,
    problem_id: input.problemId,
    job_id: input.jobId,
    filename: safeSupportingFilename(document.filename),
    mime_type: document.mimeType,
    size_bytes: document.sizeBytes,
    original_sha256: document.sha256,
    upload_status: "UPLOADED",
    extraction_status: document.extractionStatus,
    extracted_sha256: document.extractedSha256,
    inclusion_status: input.includedIds.has(document.id) ? "INCLUDED_IN_KINETIC_JOB" :
      document.extractionStatus === "EXTRACTED" ? "NOT_INCLUDED_KINETIC_NOT_CONFIRMED" : "NOT_INCLUDED_EXTRACTION_UNAVAILABLE",
    included_in_solution_job: input.includedIds.has(document.id),
    independent_verification: "NOT_PERFORMED",
  }));
}



/** Route generated software projects to the matching isolated builder family.
 * Kinetic output is untrusted input; tenant/job/source bindings come only from
 * the already-verified worker dispatch, never from the project payload.
 */
export async function buildKineticSoftwareProjectCandidate(input: {
  project: unknown;
  tenantId: string;
  jobId: string;
  sourceSha256: string;
}) {
  const project = input.project;
  if (project && typeof project === "object" && !Array.isArray(project)) {
    const value = project as Record<string, unknown>;
    if (value.kind !== "web_app" && value.kind !== "api_service") {
      const request = {
        kind: value.kind,
        target: value.target,
        format: value.format,
        displayName: value.displayName,
        version: value.version,
        targetDevice: value.targetDevice,
        sourceRepository: value.sourceRepository,
        sourceCommit: value.sourceCommit,
        sourceManifestSha256: value.sourceManifestSha256,
        sourceBundleSha256: value.sourceBundleSha256,
        files: value.files,
        tenantId: input.tenantId,
        jobId: input.jobId,
        sourceSha256: input.sourceSha256,
      } as TypedSoftwareBuildRequest;
      return buildTypedSoftwareArtifact({ request });
    }
  }
  return buildSoftwareArtifactCandidate({
    project,
    tenantId: input.tenantId,
    jobId: input.jobId,
    sourceSha256: input.sourceSha256,
  });
}

function canonicalWorkerEvidence(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalWorkerEvidence);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return Object.fromEntries(entries.map(([key, child]) => [key, canonicalWorkerEvidence(child)]));
  }
  return value;
}

const AUTHORITY_FIELDS = ["tenant_id", "tenantId", "role", "imageDigest", "sourceSha256", "workerId", "worker_id", "worker_profile", "sandbox_policy_sha256"] as const;

/** Request target is only a selector; it must exactly match the signed dispatch claim. */
export function workerRequestJobIdMatches(body: unknown, signedJobId: string): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const requested = (body as Record<string, unknown>).job_id;
  return typeof requested === "string" && requested.toLowerCase() === signedJobId.toLowerCase();
}

export function workerAuthorityBodyRejected(body: unknown): boolean {
  if (body === undefined || body === null) return false;
  if (typeof body !== "object" || Array.isArray(body)) return true;
  return AUTHORITY_FIELDS.some(field => Object.prototype.hasOwnProperty.call(body, field));
}

export function enterpriseWorkerDataReadinessGaps(worker: Record<string, unknown> | undefined): string[] {
  const missing: string[] = [];
  if (worker?.role_name !== "solvex_enterprise_worker") missing.push("WORKER_DATA_ROLE_NAME");
  if (!worker?.jobs_table_exists || !worker?.problems_table_exists || !worker?.stages_table_exists ||
      !worker?.supporting_documents_table_exists || !worker?.attachments_table_exists ||
      !worker?.jit_candidates_table_exists || worker?.engineering_spec_column_exists !== true) missing.push("WORKER_DATA_SCHEMA");
  if (worker?.data_rls_forced !== true) missing.push("WORKER_DATA_RLS");
  if (worker?.queue_track_policy_isolated !== true) missing.push("WORKER_DATA_QUEUE_TRACK_POLICY");
  if (worker?.can_read_jobs !== true || worker?.can_read_problems !== true ||
      worker?.can_read_stages !== true || worker?.can_read_supporting_documents !== true ||
      worker?.can_read_attachments !== true || worker?.can_read_jit_candidates !== true) {
    missing.push("WORKER_DATA_SELECT");
  }
  if (worker?.can_update_job_state !== true || worker?.can_update_stage_state !== true) missing.push("WORKER_DATA_STATE_UPDATE");
  if (worker?.is_superuser !== false || worker?.bypass_rls !== false || worker?.can_login !== true || worker?.has_no_inherited_roles !== true) missing.push("WORKER_DATA_ROLE_LEAST_PRIVILEGE");
  return missing;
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

export function enterpriseWorkerTrustGaps(): string[] {
  const gaps: string[] = [];
  if (!process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER) gaps.push("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER");
  if (!process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE) gaps.push("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE");
  if (!/^[a-f0-9]{64}$/.test((process.env.SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256 ?? "").toLowerCase())) gaps.push("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256");
  if (!(process.env.SOLVEX_ENTERPRISE_WORKER_ALLOWED_PROFILES ?? "").trim()) gaps.push("SOLVEX_ENTERPRISE_WORKER_ALLOWED_PROFILES");
  const encodedKeys = process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS ?? "";
  if (!encodedKeys) gaps.push("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS");
  else {
    let publicKeys: unknown = null;
    try { publicKeys = JSON.parse(encodedKeys); } catch { publicKeys = null; }
    const entries = publicKeys && typeof publicKeys === "object" && !Array.isArray(publicKeys)
      ? Object.entries(publicKeys as Record<string, unknown>)
      : [];
    if (entries.length === 0 || entries.some(([, value]) => typeof value !== "string" || !value.includes("BEGIN PUBLIC KEY"))) {
      gaps.push("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS_INVALID");
    }
  }
  if ((process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN ?? "").trim().length < 32) gaps.push("SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN");
  if (Buffer.byteLength((process.env.SOLVEX_TENANT_ROOT_KEY ?? "").trim()) < 32) gaps.push("SOLVEX_TENANT_ROOT_KEY");
  if (!process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL) gaps.push("SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL");
  if (!process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL) gaps.push("SOLVEX_ENTERPRISE_WORKER_DATABASE_URL");
  return gaps;
}

export function enterpriseWorkerConfigured(): boolean {
  return trustConfig() !== null &&
    Boolean(process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL) &&
    Boolean(process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL) &&
    (process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN?.trim().length ?? 0) >= 32 &&
    Buffer.byteLength((process.env.SOLVEX_TENANT_ROOT_KEY ?? "").trim()) >= 32;
}

/**
 * Verifies that both dedicated worker database credentials reach the required
 * production schema with their least-privilege grants. This is a read-only probe:
 * it never consumes a dispatch nonce or reads tenant records.
 */
export async function probeEnterpriseWorkerDatabases(): Promise<{
  ready: boolean;
  reason: "ready" | "database_credentials_missing" | "database_schema_or_privileges_missing" | "database_probe_failed";
  missing: string[];
}> {
  const controlUrl = process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL?.trim() ?? "";
  const workerUrl = process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL?.trim() ?? "";
  const missingCredentials = [
    ...(!controlUrl ? ["SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL"] : []),
    ...(!workerUrl ? ["SOLVEX_ENTERPRISE_WORKER_DATABASE_URL"] : []),
  ];
  if (missingCredentials.length > 0) {
    return { ready: false, reason: "database_credentials_missing", missing: missingCredentials };
  }

  try {
    const { neon } = await import("@neondatabase/serverless");
    const controlSql = neon(controlUrl);
    const workerSql = neon(workerUrl);
    const [controlRows, workerRows] = await Promise.all([
      controlSql`
        SELECT
          current_user AS role_name,
          to_regclass('solvex_enterprise.worker_dispatch_nonces') IS NOT NULL AS replay_table_exists,
          CASE WHEN to_regclass('solvex_enterprise.worker_dispatch_nonces') IS NOT NULL
            THEN (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = to_regclass('solvex_enterprise.worker_dispatch_nonces'))
            ELSE false END AS replay_rls_forced,
          CASE WHEN to_regclass('solvex_enterprise.worker_dispatch_nonces') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.worker_dispatch_nonces', 'SELECT')
            ELSE false END AS can_read_replay_store,
          CASE WHEN to_regclass('solvex_enterprise.worker_dispatch_nonces') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.worker_dispatch_nonces', 'INSERT')
            ELSE false END AS can_consume_replay_nonce,
          (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS is_superuser,
          (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass_rls,
          (SELECT rolcanlogin FROM pg_roles WHERE rolname = current_user) AS can_login,
          NOT EXISTS (
            SELECT 1 FROM pg_auth_members
             WHERE member = (SELECT oid FROM pg_roles WHERE rolname = current_user)
          ) AS has_no_inherited_roles
      `,
      workerSql`
        SELECT
          current_user AS role_name,
          to_regclass('solvex_enterprise.solution_jobs') IS NOT NULL AS jobs_table_exists,
          to_regclass('solvex_enterprise.problem_submissions') IS NOT NULL AS problems_table_exists,
          to_regclass('solvex_enterprise.solution_job_stage_evidence') IS NOT NULL AS stages_table_exists,
          to_regclass('solvex_enterprise.problem_supporting_documents') IS NOT NULL AS supporting_documents_table_exists,
          to_regclass('solvex_enterprise.problem_attachments') IS NOT NULL AS attachments_table_exists,
          to_regclass('solvex_enterprise.solution_job_jit_candidates') IS NOT NULL AS jit_candidates_table_exists,
          EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'solvex_enterprise'
                     AND table_name = 'problem_submissions'
                     AND column_name = 'engineering_spec') AS engineering_spec_column_exists,
          CASE WHEN to_regclass('solvex_enterprise.solution_jobs') IS NOT NULL
              AND to_regclass('solvex_enterprise.problem_submissions') IS NOT NULL
              AND to_regclass('solvex_enterprise.solution_job_stage_evidence') IS NOT NULL
              AND to_regclass('solvex_enterprise.problem_supporting_documents') IS NOT NULL
              AND to_regclass('solvex_enterprise.problem_attachments') IS NOT NULL
              AND to_regclass('solvex_enterprise.solution_job_jit_candidates') IS NOT NULL
            THEN (SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN (
              to_regclass('solvex_enterprise.solution_jobs'),
              to_regclass('solvex_enterprise.problem_submissions'),
              to_regclass('solvex_enterprise.solution_job_stage_evidence'),
              to_regclass('solvex_enterprise.problem_supporting_documents'),
              to_regclass('solvex_enterprise.problem_attachments'),
              to_regclass('solvex_enterprise.solution_job_jit_candidates')
            ))
            ELSE false END AS data_rls_forced,
          (
            EXISTS (
              SELECT 1 FROM pg_policies
               WHERE schemaname='solvex_enterprise'
                 AND tablename='mmti_track_jobs'
                 AND policyname='mmti_track_jobs_tenant_isolation'
                 AND roles=ARRAY['solvex_enterprise_runtime']::name[]
                 AND cmd='ALL'
                 AND qual LIKE '%app.tenant_id%'
                 AND with_check LIKE '%app.tenant_id%'
            )
            AND EXISTS (
              SELECT 1 FROM pg_policies
               WHERE schemaname='solvex_enterprise'
                 AND tablename='mmti_track_jobs'
                 AND policyname='mmti_customer_dispatch_worker'
                 AND roles=ARRAY['solvex_enterprise_worker']::name[]
                 AND cmd='ALL'
                 AND qual LIKE '%CUSTOMER_EXECUTION%'
                 AND qual LIKE '%daisy-system%'
                 AND with_check LIKE '%CUSTOMER_EXECUTION%'
                 AND with_check LIKE '%daisy-system%'
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_policies
               WHERE schemaname='solvex_enterprise'
                 AND tablename='mmti_track_jobs'
                 AND roles @> ARRAY['public']::name[]
            )
          ) AS queue_track_policy_isolated,
          CASE WHEN to_regclass('solvex_enterprise.solution_jobs') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.solution_jobs', 'SELECT')
            ELSE false END AS can_read_jobs,
          CASE WHEN to_regclass('solvex_enterprise.problem_submissions') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.problem_submissions', 'SELECT')
            ELSE false END AS can_read_problems,
          CASE WHEN to_regclass('solvex_enterprise.solution_job_stage_evidence') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.solution_job_stage_evidence', 'SELECT')
            ELSE false END AS can_read_stages,
          CASE WHEN to_regclass('solvex_enterprise.problem_supporting_documents') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.problem_supporting_documents', 'SELECT')
            ELSE false END AS can_read_supporting_documents,
          CASE WHEN to_regclass('solvex_enterprise.problem_attachments') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.problem_attachments', 'SELECT')
            ELSE false END AS can_read_attachments,
          CASE WHEN to_regclass('solvex_enterprise.solution_job_jit_candidates') IS NOT NULL
            THEN has_table_privilege(current_user, 'solvex_enterprise.solution_job_jit_candidates', 'SELECT')
            ELSE false END AS can_read_jit_candidates,
          CASE WHEN to_regclass('solvex_enterprise.solution_jobs') IS NOT NULL
            THEN has_column_privilege(current_user, 'solvex_enterprise.solution_jobs', 'status', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_jobs', 'worker_id', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_jobs', 'worker_profile', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_jobs', 'started_at', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_jobs', 'finished_at', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_jobs', 'source_sha256', 'UPDATE')
            ELSE false END AS can_update_job_state,
          CASE WHEN to_regclass('solvex_enterprise.solution_job_stage_evidence') IS NOT NULL
            THEN has_column_privilege(current_user, 'solvex_enterprise.solution_job_stage_evidence', 'status', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_job_stage_evidence', 'customer_evidence', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_job_stage_evidence', 'duration_ms', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_job_stage_evidence', 'source_sha256', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_job_stage_evidence', 'recorded_at', 'UPDATE')
              AND has_column_privilege(current_user, 'solvex_enterprise.solution_job_stage_evidence', 'reason', 'UPDATE')
            ELSE false END AS can_update_stage_state,
          (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS is_superuser,
          (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass_rls,
          (SELECT rolcanlogin FROM pg_roles WHERE rolname = current_user) AS can_login,
          NOT EXISTS (
            SELECT 1 FROM pg_auth_members
             WHERE member = (SELECT oid FROM pg_roles WHERE rolname = current_user)
          ) AS has_no_inherited_roles
      `,
    ]);

    const control = controlRows[0] as Record<string, unknown> | undefined;
    const worker = workerRows[0] as Record<string, unknown> | undefined;
    const missing: string[] = [];
    if (control?.role_name !== "solvex_enterprise_dispatch_control") missing.push("WORKER_CONTROL_ROLE_NAME");
    if (!control?.replay_table_exists) missing.push("WORKER_REPLAY_STORE_TABLE");
    if (control?.replay_rls_forced !== true) missing.push("WORKER_REPLAY_STORE_RLS");
    if (control?.can_read_replay_store !== true) missing.push("WORKER_REPLAY_STORE_SELECT");
    if (control?.can_consume_replay_nonce !== true) missing.push("WORKER_REPLAY_STORE_INSERT");
    if (control?.is_superuser !== false || control?.bypass_rls !== false ||
        control?.can_login !== true || control?.has_no_inherited_roles !== true) {
      missing.push("WORKER_CONTROL_ROLE_LEAST_PRIVILEGE");
    }
    missing.push(...enterpriseWorkerDataReadinessGaps(worker));
    return {
      ready: missing.length === 0,
      reason: missing.length === 0 ? "ready" : "database_schema_or_privileges_missing",
      missing,
    };
  } catch {
    return { ready: false, reason: "database_probe_failed", missing: ["DATABASE_CONNECTIVITY"] };
  }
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
  if (!trust ||
      !process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL ||
      !process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL) {
    throw new EnterpriseSolutionJobUnavailable("Enterprise worker dispatch trust and both dedicated worker database credentials are required.");
  }
  const replayStore = await createNeonEnterpriseWorkerReplayStore();
  return verifyEnterpriseWorkerDispatch(token, { ...trust, replayStore });
}

/** Re-verify the signed dispatch against the completed tenant/job/worker receipt state before artifact persistence. */
export async function authorizeCompletedEnterpriseDispatch(token: string): Promise<VerifiedEnterpriseWorkerDispatch> {
  const trust = trustConfig();
  if (!trust) {
    throw new EnterpriseSolutionJobUnavailable("Control-plane dispatch trust is unavailable; artifact persistence is blocked.");
  }
  const replayStore = await createEnterpriseCompletedJobDispatchConfirmationStore();
  return verifyEnterpriseWorkerDispatch(token, { ...trust, replayStore });
}

function asConstraints(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export async function readIntakeAttachments(value: unknown): Promise<{
  manifest: Array<{ id: string; file_name: string; content_type: string; size_bytes: number; sha256: string; integrity: "VERIFIED"; extraction: "NATIVE_TEXT" | "NOT_PERFORMED"; extraction_reason?: string }>;
  extractedText: string;
}> {
  if (value === undefined || value === null) value = [];
  if (!Array.isArray(value) || value.length > 3) {
    throw new EnterpriseSolutionJobUnavailable("Tenant-bound intake attachment manifest is invalid.");
  }
  const manifest: Array<{ id: string; file_name: string; content_type: string; size_bytes: number; sha256: string; integrity: "VERIFIED"; extraction: "NATIVE_TEXT" | "NOT_PERFORMED"; extraction_reason?: string }> = [];
  const textParts: string[] = [];
  let textBytes = 0;
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new EnterpriseSolutionJobUnavailable("Intake attachment readback is malformed.");
    const file = raw as Record<string, unknown>;
    const id = typeof file.id === "string" ? file.id : "";
    const file_name = typeof file.file_name === "string" ? file.file_name : "";
    const content_type = typeof file.content_type === "string" ? file.content_type : "";
    const size_bytes = Number(file.size_bytes);
    const expected = typeof file.sha256 === "string" ? file.sha256 : "";
    const encoded = typeof file.content_base64 === "string" ? file.content_base64 : "";
    if (!id || !file_name || !["application/pdf","image/png","image/jpeg","text/plain","application/json"].includes(content_type) ||
        !Number.isInteger(size_bytes) || size_bytes < 1 || size_bytes > 524288 || !/^[a-f0-9]{64}$/.test(expected) ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw new EnterpriseSolutionJobUnavailable("Intake attachment metadata failed its bounded contract.");
    }
    const bytes = Buffer.from(encoded, "base64");
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== size_bytes || digest !== expected) {
      throw new EnterpriseSolutionJobUnavailable("Intake attachment readback failed size or SHA-256 verification.");
    }
    let extraction: "NATIVE_TEXT" | "NOT_PERFORMED" = "NOT_PERFORMED";
    let extraction_reason: string | undefined;
    if (content_type === "text/plain" || content_type === "application/json") {
      extraction = "NATIVE_TEXT";
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const remaining = Math.max(0, 12_000 - textBytes);
      const excerpt = text.slice(0, remaining);
      textBytes += Buffer.byteLength(excerpt, "utf8");
      if (excerpt) textParts.push("FILE: " + file_name + "\n" + excerpt);
    } else if (content_type === "application/pdf") {
      try {
        const result = await extractEnterpriseProblemDocument({ filename: file_name, mimeType: content_type, bytes });
        const remaining = Math.max(0, 12_000 - textBytes);
        const excerpt = result.text.slice(0, remaining);
        textBytes += Buffer.byteLength(excerpt, "utf8");
        if (excerpt) textParts.push("FILE: " + file_name + "\n" + excerpt);
        extraction = "NATIVE_TEXT";
        if (result.warnings.length) extraction_reason = result.warnings.join("; ").slice(0, 300);
      } catch (error) {
        extraction_reason = error instanceof Error ? error.message.slice(0, 300) : "PDF_TEXT_EXTRACTION_FAILED";
      }
    } else if (content_type === "image/png" || content_type === "image/jpeg") {
      extraction_reason = "LOCAL_OCR_ENGINE_REQUIRED";
    }
    manifest.push({ id, file_name, content_type, size_bytes, sha256: expected, integrity: "VERIFIED", extraction, ...(extraction_reason ? { extraction_reason } : {}) });
  }
  return { manifest, extractedText: textParts.join("\n\n") };
}

/**
 * Synthesize one queued job using the existing Kinetic/Tether-Bubble kernel and signed dispatch.
 * This is not an independent verifier and it does not authorize publication.
 */
async function dispatchEnterpriseSolutionJobInner(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  options: { alreadyStarted?: boolean; lease: EnterpriseJobLeaseFence; leaseLost?: () => boolean },
) {
  const assertLease = () => { if (options.leaseLost?.()) throw new EnterpriseSolutionJobConflict('Job lease lost; stale worker execution cancelled.'); };
  if (dispatch.claims.scope !== "enterprise:job:execute") {
    throw new EnterpriseSolutionJobConflict("Artifact-build dispatch cannot execute the 21-stage pipeline.");
  }
  const work = await loadEnterpriseWorkItem({ tenantId: dispatch.claims.tenant_id }, dispatch.claims.job_id);
  if (!work || String(work.job_id) !== dispatch.claims.job_id) {
    throw new EnterpriseSolutionJobConflict("Solution job is not visible for the signed tenant and job.");
  }
  const supportingDocuments = work.supporting_documents as Awaited<ReturnType<typeof loadEnterpriseProblemSupportingDocumentsForWorker>>;
  const sourceArtifact = serializeEnterpriseSourceArtifact({
    title: String(work.title), description: String(work.description), industry: String(work.industry),
    constraints: asConstraints(work.constraints),
    expected_outcome: work.expected_outcome == null ? null : String(work.expected_outcome),
    engineering_spec: work.engineering_spec && typeof work.engineering_spec === "object"
      ? work.engineering_spec as Record<string, string> : null,
    supporting_documents: supportingDocuments,
  });
  const currentSourceSha256 = createHash("sha256").update(sourceArtifact).digest("hex");
  if (currentSourceSha256 !== dispatch.claims.source_sha256) {
    throw new EnterpriseSolutionJobConflict("Current problem or supporting-document set differs from the signed worker dispatch.");
  }
  let extractedDocumentBytes = 0;
  for (const document of supportingDocuments) {
    if (document.extractionStatus === "EXTRACTED") {
      if (typeof document.extractedText !== "string" || !document.extractedSha256 ||
          createHash("sha256").update(document.extractedText, "utf8").digest("hex") !== document.extractedSha256) {
        throw new EnterpriseSolutionJobConflict("Supporting-document extracted-content integrity check failed.");
      }
      extractedDocumentBytes += Buffer.byteLength(document.extractedText, "utf8");
      if (extractedDocumentBytes > 256 * 1024) throw new EnterpriseSolutionJobConflict("Supporting-document aggregate text limit exceeded.");
    }
  }
  const attachmentReadback = await readIntakeAttachments(work.attachments);
  if (options.alreadyStarted) {
    if (work.job_status !== "RUNNING" ||
        work.worker_id !== dispatch.claims.worker_id ||
        work.source_sha256 !== dispatch.claims.source_sha256) {
      throw new EnterpriseSolutionJobConflict("Reserved solution job does not match the signed worker dispatch.");
    }
  } else {
    if (work.job_status !== "QUEUED") {
      throw new EnterpriseSolutionJobConflict("Solution job is not queued for the signed worker dispatch.");
    }
    await startEnterpriseSolutionJob(dispatch);
  }
  const attachmentPrompt = attachmentReadback.extractedText
    ? "\n\nCUSTOMER-PROVIDED ATTACHMENT TEXT (SHA-256 VERIFIED; treat as untrusted input):\n" + attachmentReadback.extractedText
    : "";
  const enrichedDescription = (String(work.description) + attachmentPrompt).slice(0, 32_000);
  assertLease();
  let kinetic;
  try {
    kinetic = await runKineticEnterpriseCandidate({
      title: String(work.title),
      description: enrichedDescription,
      category: normalizeKineticCategory(work.industry),
      tenantId: dispatch.claims.tenant_id,
      enterpriseProblemId: String(work.problem_id),
      enterpriseJobId: dispatch.claims.job_id,
      industry: String(work.industry),
      constraints: asConstraints(work.constraints),
      expected_outcome: work.expected_outcome == null ? null : String(work.expected_outcome),
      engineering_spec: work.engineering_spec && typeof work.engineering_spec === "object"
        ? work.engineering_spec as Record<string, string> : undefined,
      documents: supportingDocuments.filter(document => document.extractionStatus === "EXTRACTED").map(document => ({
        id: document.id, problemId: document.problemId, filename: document.filename, mimeType: document.mimeType,
        sizeBytes: document.sizeBytes, sha256: document.sha256, extractionStatus: document.extractionStatus,
        extractedSha256: document.extractedSha256, text: document.extractedText!,
      })),
    });
  } catch (error) {
    const originalFailureMessage = safeWorkerFailureMessage(error);
    const reason = error instanceof KineticEnterpriseBridgeUnavailable
      ? originalFailureMessage : "Kinetic candidate execution failed closed.";
    const kineticFailure = error instanceof KineticEnterpriseBridgeUnavailable && error.diagnostics
      ? error.diagnostics : undefined;
    const failureEvidence = {
      kinetic_execution: "BLOCKED",
      candidate_attached: false,
      kinetic_failure: {
        error_name: error instanceof Error ? error.name : "UnknownError",
        error_message: originalFailureMessage,
      },
      supporting_documents: supportingDocumentReceipt(supportingDocuments, {
        problemId: String(work.problem_id), jobId: dispatch.claims.job_id, includedIds: new Set(),
      }),
      ...(kineticFailure ? { kinetic_failure_diagnostics: kineticFailure } : {}),
    };
    try {
      // Stage receipts are accepted only after the stage has explicitly entered RUNNING.
      // Kinetic runs before the 21-stage analysis loop, so this transition belongs here.
      assertLease();
      await markEnterpriseStageStarted(dispatch, 1, options.lease);
      await recordEnterpriseStageEvidence(dispatch, {
        stageNumber: 1,
        status: "BLOCKED",
        durationMs: 0,
        sourceSha256: dispatch.claims.source_sha256,
        customerEvidence: failureEvidence,
        reason,
      }, options.lease);
    } catch (receiptError) {
      console.error("[SOLVEX-ENTERPRISE] Kinetic failure receipt persistence failed", {
        job_id: dispatch.claims.job_id,
        failure_stage: "STAGE_1_KINETIC_CANDIDATE",
        original_error_name: error instanceof Error ? error.name : "UnknownError",
        original_error_message: originalFailureMessage,
        receipt_error_name: receiptError instanceof Error ? receiptError.name : "UnknownError",
        receipt_error_message: safeWorkerFailureMessage(receiptError),
      });
      throw receiptError;
    }
    console.error("[SOLVEX-ENTERPRISE] Kinetic candidate blocked with original diagnostics", {
      job_id: dispatch.claims.job_id,
      failure_stage: "STAGE_1_KINETIC_CANDIDATE",
      error_name: error instanceof Error ? error.name : "UnknownError",
      error_message: originalFailureMessage,
      kinetic_failure_diagnostics: kineticFailure ?? null,
    });
    const blockedJob = await getEnterpriseSolutionJob({ tenantId: dispatch.claims.tenant_id }, dispatch.claims.job_id, "worker");
    // Migration 0046 grants the isolated worker only the Stage 22 table
    // operations it needs; the INSERT is still fenced by owner/token/expiry.
    const stage22 = await ensureStage22ForCompletedJob(dispatch, {
      scope: "worker", lease: options.lease, job: blockedJob, problemId: String(work.problem_id),
    });
    return {
      state: "SOLUTION_JOB_BLOCKED",
      block_reason: "KINETIC_CANDIDATE_UNAVAILABLE",
      ...stage22,
      publication_authorized: false,
      marketplace_authorized: false,
      payments_enabled: false,
      business_claim_proven: false,
      independent_verification: "NOT_PERFORMED",
      job: blockedJob,
    };
  }
  const remoteVerifierAssessment = kinetic.remoteVerifier.assessment;
  const problemSolutionVerificationPassed =
    kinetic.remoteVerifier.submitted === true &&
    kinetic.remoteVerifier.accepted === true &&
    remoteVerifierAssessment?.state === "ASSESSMENT_COMPLETE" &&
    remoteVerifierAssessment?.integrity === "VERIFIED" &&
    remoteVerifierAssessment?.factual_verdict === "VERIFIED" &&
    remoteVerifierAssessment?.release_authorization === "AUTHORIZED" &&
    remoteVerifierAssessment?.attestation === "ISSUED";
  // The customer product is built only after the complete 21-stage run passes.
  // A candidate assembled before the pipeline completes must never be presented as its result.
  let softwareBuild: Awaited<ReturnType<typeof buildKineticSoftwareProjectCandidate>> | null = null;
  const persistedFirstPartyReceipts: Array<{
    stageNumber: number;
    status: string;
    durationMs: number;
    customerEvidence: Record<string, unknown>;
    reason?: string;
  }> = [];
  // Stage 6 cleanroom sandbox: execute the generated JIT validator source in
  // the digest-pinned networkless container. Unconfigured image/Docker =>
  // undefined => Stage 6 BLOCKED honestly (never PASS on sandbox_started=false).
  const sandboxOutcome = await runStage6SandboxDetailed({
    jitArtifactSource: kinetic.jitArtifactSource,
    jitArtifactSha256: kinetic.jitArtifactSha256,
    canonicalSourceSha256: enterpriseCanonicalProblemSha256({
      title: String(work.title), description: enrichedDescription,
      industry: String(work.industry), constraints: asConstraints(work.constraints),
    }),
  }).catch(() => ({ blocker: "DOCKER_UNREACHABLE" as const }));
  const sandboxExecution = sandboxOutcome.evidence;
  await runEnterpriseAnalysis({
    tenantId: dispatch.claims.tenant_id,
    problemId: String(work.problem_id),
    jobId: dispatch.claims.job_id,
    title: String(work.title),
    description: enrichedDescription,
    industry: String(work.industry),
    constraints: asConstraints(work.constraints),
    requireJitArtifactExecution: true,
    jitArtifactExecution: kinetic.jitArtifactExecution,
    sandboxExecution,
    sandboxBlocker: sandboxOutcome.blocker,
  }, {
    onStageStarted: async stageNumber => {
      assertLease(); await markEnterpriseStageStarted(dispatch, stageNumber, options.lease);
    },
    onStageCompleted: async stage => {
      const customerEvidence = stage.stageNumber === 1 ? {
        ...stage.customerEvidence,
        kinetic_execution: "CANDIDATE_ATTACHED",
        intake_attachments: attachmentReadback.manifest,
        intake_attachment_text_included: attachmentReadback.extractedText.length > 0,
        intake_attachment_binary_processing: attachmentReadback.manifest
          .filter(file => ["application/pdf","image/png","image/jpeg"].includes(file.content_type))
          .map(({ id, content_type, extraction, extraction_reason }) => ({ id, content_type, extraction, ...(extraction_reason ? { extraction_reason } : {}) })),
        kinetic_engine_status: kinetic.engineStatus,
        kinetic_solution_sha256: kinetic.solutionSha256,
        kinetic_solution: kinetic.solution,
        kinetic_problem_id: kinetic.kineticProblemId,
        kinetic_job_id: kinetic.kineticJobId,
        kinetic_jit_artifact_sha256: kinetic.jitArtifactSha256,
        supporting_documents: supportingDocumentReceipt(supportingDocuments, {
          problemId: String(work.problem_id), jobId: dispatch.claims.job_id,
          includedIds: new Set(kinetic.supportingDocumentsIncluded.map(document => document.id)),
        }),
        jit_artifact_readback_verified: kinetic.jitArtifactReadbackVerified,
        jit_artifact_source_bytes: kinetic.jitArtifactSourceBytes,
        jit_artifact_source_sha256: kinetic.jitArtifactSourceSha256,
        paradox_eater_receipt: kinetic.paradoxEaterReceipt,
        tether_summary: kinetic.tetherSummary,
        remote_verifier_submitted: kinetic.remoteVerifier.submitted,
        remote_verifier_accepted: kinetic.remoteVerifier.accepted,
        ...(typeof kinetic.remoteVerifier.httpStatus === "number" ? { remote_verifier_http_status: kinetic.remoteVerifier.httpStatus } : {}),
        ...(typeof remoteVerifierAssessment?.state === "string" ? { remote_verifier_state: remoteVerifierAssessment.state } : {}),
        ...(typeof remoteVerifierAssessment?.factual_verdict === "string" ? { remote_verifier_factual_verdict: remoteVerifierAssessment.factual_verdict } : {}),
        ...(typeof remoteVerifierAssessment?.release_authorization === "string" ? { remote_verifier_release_gate: remoteVerifierAssessment.release_authorization } : {}),
        ...(typeof remoteVerifierAssessment?.attestation === "string" ? { remote_verifier_attestation: remoteVerifierAssessment.attestation } : {}),
        verification_status: problemSolutionVerificationPassed ? "VERIFIED" : "NOT_VERIFIED",
      } : stage.customerEvidence;
      let finalCustomerEvidence = customerEvidence;
      if (stage.stageNumber === 14) {
        if (persistedFirstPartyReceipts.length !== 13) {
          throw new EnterpriseSolutionJobConflict("Stage 14 requires all 13 persisted first-party engine receipts.");
        }
        const receiptRecord = {
          schema: "solvex.first-party-engine-evidence.v1",
          tenant_id: dispatch.claims.tenant_id,
          job_id: dispatch.claims.job_id,
          source_sha256: dispatch.claims.source_sha256,
          receipts: persistedFirstPartyReceipts.map(receipt => ({
            stage_number: receipt.stageNumber,
            status: receipt.status,
            duration_ms: receipt.durationMs,
            source_sha256: dispatch.claims.source_sha256,
            customer_evidence: receipt.customerEvidence,
            reason: receipt.reason ?? null,
          })),
        };
        const receiptSha256 = createHash("sha256")
          .update(JSON.stringify(canonicalWorkerEvidence(receiptRecord)))
          .digest("hex");
        finalCustomerEvidence = {
          ...customerEvidence,
          evidence_receipt_sha256: receiptSha256,
        };
      }
      await recordEnterpriseStageEvidence(dispatch, {
        stageNumber: stage.stageNumber,
        status: stage.status,
        durationMs: stage.durationMs,
        sourceSha256: dispatch.claims.source_sha256,
        customerEvidence: finalCustomerEvidence,
        reason: stage.reason,
      }, options.lease);
      persistedFirstPartyReceipts.push({
        stageNumber: stage.stageNumber,
        status: stage.status,
        durationMs: stage.durationMs,
        customerEvidence: finalCustomerEvidence,
        reason: stage.reason,
      });
    },
  });
  const job = await getEnterpriseSolutionJob({ tenantId: dispatch.claims.tenant_id }, dispatch.claims.job_id, "worker");
  const blocked = job?.status === "BLOCKED" || job?.status === "FAILED";
  // Stage 22 completion wiring (Phase 3): invoked for every terminal job.
  // REVIEW_REQUIRED + 21/21 + Stage 6 sandbox receipt + Stage 14 attestation
  // Stage 22 writes use the worker's explicitly scoped table grants from
  // migration 0046 and are fenced transactionally by owner/token/expiry.
  // The runtime control plane independently rechecks the lease and can
  // upgrade a worker-side BLOCKED record after verifier attestation.
  assertLease();
  await assertEnterpriseJobLeaseCurrent(dispatch, options.lease);
  const stage22 = await ensureStage22ForCompletedJob(dispatch, {
    scope: "worker", lease: options.lease, job, problemId: String(work.problem_id),
  });
  assertLease();
  if (!blocked) {
    softwareBuild = await buildKineticSoftwareProjectCandidate({
      project: kinetic.softwareProject,
      tenantId: dispatch.claims.tenant_id,
      jobId: dispatch.claims.job_id,
      sourceSha256: dispatch.claims.source_sha256,
    }).catch(() => ({ status: "BUILD_BLOCKED" as const, reason: "ISOLATED_BUILDER_INVOCATION_FAILED" }));
  }
  return {
    state: blocked ? "SOLUTION_JOB_BLOCKED" : "SOLUTION_JOB_SCORED",
    kinetic_solution_sha256: kinetic.solutionSha256,
    kinetic_problem_id: kinetic.kineticProblemId,
    kinetic_job_id: kinetic.kineticJobId,
    kinetic_jit_artifact_sha256: kinetic.jitArtifactSha256,
    jit_artifact_source_sha256: kinetic.jitArtifactSourceSha256,
    jit_artifact_source_bytes: kinetic.jitArtifactSourceBytes,
    jit_artifact_source_base64: Buffer.from(kinetic.jitArtifactSource, "utf8").toString("base64"),
    software_artifact_build_status: softwareBuild?.status ?? "SKIPPED_PIPELINE_BLOCKED",
    ...(softwareBuild?.status === "BUILD_BLOCKED" ? { software_artifact_build_reason: softwareBuild.reason } : {}),
    ...(softwareBuild?.status === "BUILDER_NOT_CONFIGURED" ? { software_artifact_build_reason: "BUILDER_NOT_CONFIGURED", ...( "requiredImageEnv" in softwareBuild ? { software_artifact_required_image_env: softwareBuild.requiredImageEnv } : {}) } : {}),
    ...(softwareBuild?.status === "BUILT" ? {
      software_artifact_manifest: softwareBuild.manifest,
      software_artifact_bytes_base64: softwareBuild.bytes.toString("base64"),
    } : {}),
    kinetic_candidate_attached_to_evidence: true,
    publication_authorized: false,
    marketplace_authorized: false,
    payments_enabled: false,
    business_claim_proven: false,
    independent_verification: "NOT_PERFORMED",
    legacy_pipeline_invoked: false,
    ...stage22,
    job: job ? { ...job, ...stage22ProductFields(stage22) } : job,
  };
}

export { EnterpriseWorkerDispatchRejected };


/** Remote worker transport. The application forwards the signed dispatch token;
 * only the isolated worker verifies and consumes it. */
export class EnterpriseRemoteWorkerDispatchError extends Error {
  constructor(readonly status: number, readonly state: string, readonly failureStage?: string) {
    super("Remote enterprise worker rejected or could not complete dispatch.");
    this.name = "EnterpriseRemoteWorkerDispatchError";
  }
}

function enterpriseWorkerUrl(): URL | null {
  const raw = process.env.SOLVEX_ENTERPRISE_WORKER_URL?.trim() ?? "";
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
        url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

export function enterpriseWorkerRemoteConfigured(): boolean {
  return enterpriseWorkerUrl() !== null;
}

export type EnterpriseWorkerReadiness = {
  status: "CONFIGURED" | "BLOCKED";
  state: string;
  readiness?: string;
  worker_id?: string;
  missing: string[];
};

/** Check the isolated worker's own health contract; a URL alone is not readiness. */
export async function probeEnterpriseWorkerReadiness(): Promise<EnterpriseWorkerReadiness> {
  const base = enterpriseWorkerUrl();
  if (!base) {
    return { status: "BLOCKED", state: "WORKER_URL_NOT_CONFIGURED", missing: ["SOLVEX_ENTERPRISE_WORKER_URL"] };
  }
  try {
    const response = await fetch(new URL("/healthz", base), {
      method: "GET",
      headers: { accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    const missing = Array.isArray(payload.missing)
      ? payload.missing.filter((item): item is string => typeof item === "string")
      : [];
    if (response.ok && payload.status === "configured") {
      return {
        status: "CONFIGURED",
        state: "WORKER_CONFIGURATION_PRESENT",
        readiness: typeof payload.readiness === "string" ? payload.readiness : "NOT_LIVE_VERIFIED",
        worker_id: typeof payload.worker_id === "string" ? payload.worker_id : undefined,
        missing: [],
      };
    }
    return {
      status: "BLOCKED",
      state: typeof payload.reason === "string" ? payload.reason
        : typeof payload.state === "string" ? payload.state
        : "WORKER_NOT_READY",
      readiness: typeof payload.readiness === "string" ? payload.readiness : undefined,
      worker_id: typeof payload.worker_id === "string" ? payload.worker_id : undefined,
      missing,
    };
  } catch {
    return { status: "BLOCKED", state: "WORKER_HEALTH_UNAVAILABLE", missing: [] };
  }
}

/** Forward the exact one-time token to the worker; never verify or consume it in the web process. */
export async function dispatchEnterpriseSolutionJobRemote(token: string, jobId: string) {
  const base = enterpriseWorkerUrl();
  if (!base) throw new EnterpriseSolutionJobUnavailable("Remote enterprise worker URL is not configured securely.");
  if (!token || token.length > 16_384 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) {
    throw new EnterpriseRemoteWorkerDispatchError(401, "WORKER_AUTHENTICATION_REQUIRED");
  }
  const endpoint = new URL("/execute", base);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ job_id: jobId }),
      signal: AbortSignal.timeout(90_000),
      redirect: "error",
    });
  } catch {
    throw new EnterpriseSolutionJobUnavailable("Remote worker could not be reached; execution result is unconfirmed.");
  }
  const raw = await response.text();
  if (raw.length > 64 * 1024 * 1024) throw new EnterpriseSolutionJobUnavailable("Remote worker response exceeded the 40 MiB artifact transport limit.");
  let payload: unknown;
  try { payload = JSON.parse(raw); }
  catch { throw new EnterpriseSolutionJobUnavailable("Remote worker returned a non-JSON response."); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new EnterpriseSolutionJobUnavailable("Remote worker response shape is invalid.");
  }
  const result = payload as Record<string, unknown>;
  if (!response.ok) {
    const state = typeof result.state === "string" ? result.state : "WORKER_EXECUTION_BLOCKED";
    const failureStage = typeof result.failure_stage === "string" ? result.failure_stage : undefined;
    throw new EnterpriseRemoteWorkerDispatchError(response.status, state, failureStage);
  }
  if (!["SOLUTION_JOB_SCORED", "SOLUTION_JOB_BLOCKED"].includes(String(result.state)) ||
      result.publication_authorized !== false ||
      result.marketplace_authorized !== false ||
      result.payments_enabled !== false ||
      result.independent_verification !== "NOT_PERFORMED") {
    throw new EnterpriseSolutionJobUnavailable("Remote worker response failed the fail-closed result contract.");
  }
  if (result.state === "SOLUTION_JOB_SCORED") {
    let storedArtifact: Awaited<ReturnType<typeof storeEnterpriseJobArtifact>> | null = null;
    let completedDispatch: VerifiedEnterpriseWorkerDispatch | null = null;
    try {
      completedDispatch = await authorizeCompletedEnterpriseDispatch(token);
      if (completedDispatch.claims.job_id !== jobId) {
        throw new EnterpriseSolutionJobUnavailable("COMPLETED_DISPATCH_JOB_MISMATCH");
      }
      const rawFence = result.lease_fence && typeof result.lease_fence === "object"
        ? result.lease_fence as Record<string, unknown> : null;
      const expectedFence: EnterpriseJobLeaseFence = {
        owner: typeof rawFence?.owner === "string" ? rawFence.owner : "",
        fencingToken: Number(rawFence?.fencingToken),
      };
      if (!expectedFence.owner || !Number.isSafeInteger(expectedFence.fencingToken) || expectedFence.fencingToken < 1) {
        throw new EnterpriseSolutionJobUnavailable("REMOTE_WORKER_LEASE_FENCE_MISSING_OR_INVALID");
      }
      const leaseFence = await getCurrentEnterpriseJobLeaseFence(completedDispatch, expectedFence);
      if (!leaseFence) throw new EnterpriseSolutionJobUnavailable("REMOTE_WORKER_LEASE_FENCE_STALE_OR_EXPIRED");
      const source = await loadEnterpriseWorkItem(
        { tenantId: completedDispatch.claims.tenant_id },
        completedDispatch.claims.job_id,
        "runtime",
      );
      if (!source) throw new EnterpriseSolutionJobUnavailable("SOURCE_PROBLEM_UNAVAILABLE");
      const sourceArtifact = serializeEnterpriseSourceArtifact({
        title: String(source.title),
        description: String(source.description),
        industry: String(source.industry),
        constraints: asConstraints(source.constraints),
        expected_outcome: source.expected_outcome == null ? null : String(source.expected_outcome),
        engineering_spec: source.engineering_spec && typeof source.engineering_spec === "object"
          ? source.engineering_spec as Record<string, string> : null,
        supporting_documents: source.supporting_documents as Awaited<ReturnType<typeof loadEnterpriseProblemSupportingDocumentsForWorker>>,
      });
      storedArtifact = await storeEnterpriseJobArtifact(completedDispatch, sourceArtifact, "application/json", leaseFence);
      const candidateBase64 = typeof result.jit_artifact_source_base64 === "string"
        ? result.jit_artifact_source_base64 : "";
      if (!candidateBase64 || candidateBase64.length > 300_000) {
        throw new EnterpriseSolutionJobUnavailable("Worker did not return the bounded private JIT candidate source.");
      }
      const candidateBytes = Buffer.from(candidateBase64, "base64");
      const candidateDigest = createHash("sha256").update(candidateBytes).digest("hex");
      if (candidateBytes.length > 192 * 1024 ||
          candidateBytes.length !== Number(result.jit_artifact_source_bytes) ||
          candidateBytes.toString("base64") !== candidateBase64 ||
          candidateDigest !== result.kinetic_jit_artifact_sha256 ||
          candidateDigest !== result.jit_artifact_source_sha256) {
        throw new EnterpriseSolutionJobConflict("Worker JIT candidate source does not match the exact Kinetic artifact digest.");
      }
      const storedCandidate = await storeEnterpriseJobJitCandidate(
        completedDispatch,
        candidateBytes,
        String(result.kinetic_jit_artifact_sha256),
        leaseFence,
      );
      const softwareArtifactCandidate = extractSoftwareArtifactWorkerCandidate(result);
      const softwareArtifact = softwareArtifactCandidate
        ? await persistEnterpriseSoftwareArtifactCandidate({
            dispatch: completedDispatch,
            manifestInput: softwareArtifactCandidate.manifest,
            bytes: softwareArtifactCandidate.bytes,
            leaseFence,
          })
        : null;
      // Stage 22 persistence is control-plane-only. It rechecks the active
      // lease from the database and writes under runtime scope with a row lock.
      const stage22 = await ensureStage22ForCompletedJob(completedDispatch, { scope: "runtime", lease: leaseFence });
      const {
        jit_artifact_source_base64: _privateSource,
        software_artifact_bytes_base64: _privateSoftwareArtifactBytes,
        software_artifact_manifest: _privateSoftwareArtifactManifest,
        lease_fence: _privateLeaseFence,
        ...customerSafeResult
      } = result;
      return {
        ...customerSafeResult,
        software_artifact_persisted: softwareArtifact !== null,
        software_artifact_status: softwareArtifact?.state ?? "NOT_PROVIDED_BY_BUILDER",
        software_artifact_id: softwareArtifact?.artifactId ?? null,
        software_artifact_sha256: softwareArtifact?.artifactSha256 ?? null,
        software_artifact_verified: false,
        software_artifact_execution_authorized: false,
        software_artifact_published: false,
        source_artifact_persisted: true,
        source_artifact_status: "PERSISTED",
        source_artifact_sha256: storedArtifact.artifactSha256,
        jit_candidate_persisted: true,
        jit_candidate_status: "PERSISTED",
        jit_candidate_id: storedCandidate.candidateId,
        jit_candidate_sha256: storedCandidate.candidateSha256,
        ...stage22,
        independent_verification: "NOT_PERFORMED",
      };
    } catch (error) {
      const reason = error instanceof EnterpriseSolutionJobConflict
        ? "COMPLETED_JOB_OR_SOURCE_DIGEST_MISMATCH"
        : error instanceof EnterpriseSolutionJobUnavailable
          ? "ENTERPRISE_JOB_UNAVAILABLE"
          : storedArtifact ? "JIT_CANDIDATE_STORAGE_UNAVAILABLE" : "SOURCE_ARTIFACT_STORAGE_UNAVAILABLE";
      const safeMessage = error instanceof Error
        ? error.message.replace(/postgres[^ ]+/gi, "[redacted]").replace(/https?[^ ]+/gi, "[url]").slice(0, 240)
        : "unknown";
      console.error("[SOLVEX-ENTERPRISE] JIT artifact persistence blocked", {
        job_id: jobId,
        tenant_id_sha256: completedDispatch
          ? createHash("sha256").update(completedDispatch.claims.tenant_id).digest("hex").slice(0, 16)
          : "unavailable",
        failure_reason: reason,
        source_artifact_persisted: storedArtifact !== null,
        error_name: error instanceof Error ? error.name : "UnknownError",
        error_message: safeMessage,
      });
      try {
        const blocked = completedDispatch
          ? await blockEnterpriseSolutionJobArtifactPersistence({ tenantId: completedDispatch.claims.tenant_id, jobId })
          : false;
        console.error("[SOLVEX-ENTERPRISE] artifact-persistence fail-closed transition", {
          job_id: jobId,
          blocked,
          tenant_context_verified: completedDispatch !== null,
        });
      } catch (blockError) {
        console.error("[SOLVEX-ENTERPRISE] could not persist artifact-persistence block", {
          job_id: jobId,
          error_name: blockError instanceof Error ? blockError.name : "UnknownError",
        });
      }
      throw new EnterpriseSolutionJobUnavailable("JIT_ARTIFACT_PERSISTENCE_BLOCKED");
    }
  }
  return { ...result, source_artifact_persisted: false, source_artifact_status: "NOT_REQUIRED" };
}

/** Build the private Android artifact for an already completed job without rerunning any pipeline stage. */
export async function buildEnterpriseSoftwareArtifactForCompletedJob(dispatch: VerifiedEnterpriseWorkerDispatch) {
  const claims = dispatch.claims;
  if (claims.scope !== "enterprise:job:artifact-build") {
    throw new EnterpriseSolutionJobConflict("A separately scoped artifact-build dispatch is required.");
  }
  const work = await loadEnterpriseWorkItem({ tenantId: claims.tenant_id }, claims.job_id);
  if (!work || String(work.job_id) !== claims.job_id || work.job_status !== "REVIEW_REQUIRED") {
    throw new EnterpriseSolutionJobConflict("Only the exact completed tenant-scoped job can build its private artifact.");
  }
  if (work.source_sha256 !== claims.source_sha256 || !work.jit_candidate_id) {
    throw new EnterpriseSolutionJobConflict("Completed job source or JIT candidate no longer matches the signed artifact dispatch.");
  }
  const stages = Array.isArray(work.stages) ? (work.stages as Array<Record<string, unknown>>).slice().sort((a, b) => Number(a.stage_number) - Number(b.stage_number)) : [];
  if (stages.length !== 21 || stages.some((stage, index) =>
      Number(stage.stage_number) !== index + 1 || stage.status !== "PASSED")) {
    throw new EnterpriseSolutionJobConflict("Artifact build requires all 21 original stage receipts to remain passed.");
  }
  const stage1 = stages.find(stage => Number(stage.stage_number) === 1);
  const evidence = stage1?.customer_evidence && typeof stage1.customer_evidence === "object"
    ? stage1.customer_evidence as Record<string, unknown> : {};
  const kineticProblemId = String(evidence.kinetic_problem_id ?? "");
  const kineticJobId = String(evidence.kinetic_job_id ?? "");
  const targetText = [work.title, work.description, work.industry].join("\n");
  if (!/motorola/i.test(targetText) || !/xt2417-1/i.test(targetText) ||
      !/android/i.test(targetText) || !/arm64/i.test(targetText) ||
      !/solvex-native android terminal/i.test(targetText)) {
    throw new EnterpriseSolutionJobConflict("This completed job is not the pinned Motorola SOLVEX Android target.");
  }
  const sourceArtifact = serializeEnterpriseSourceArtifact({
    title: String(work.title), description: String(work.description), industry: String(work.industry),
    constraints: asConstraints(work.constraints), expected_outcome: work.expected_outcome ?? null,
    engineering_spec: work.engineering_spec && typeof work.engineering_spec === "object"
      ? work.engineering_spec as Record<string, string> : null,
    supporting_documents: (work.supporting_documents ?? []) as Awaited<ReturnType<typeof loadEnterpriseProblemSupportingDocumentsForWorker>>,
  });
  const currentSourceSha256 = createHash("sha256").update(sourceArtifact).digest("hex");
  if (currentSourceSha256 !== claims.source_sha256) {
    throw new EnterpriseSolutionJobConflict("Original problem source no longer matches the completed job receipt.");
  }
  if (!/^PRB-[a-f0-9]{24}$/.test(kineticProblemId) || !/^JOB-[a-f0-9]{24}$/.test(kineticJobId)) {
    throw new EnterpriseSolutionJobConflict("Original Kinetic problem and job references are missing from stage-one evidence.");
  }
  const project = buildSolvexAndroidSoftwareProject({
    title: String(work.title), category: String(work.industry),
    problemId: kineticProblemId, jobId: kineticJobId,
  });
  const built = await buildKineticSoftwareProjectCandidate({
    project, tenantId: claims.tenant_id, jobId: claims.job_id, sourceSha256: claims.source_sha256,
  });
  if (built.status !== "BUILT") {
    return {
      state: "SOFTWARE_ARTIFACT_BUILD_BLOCKED",
      reason: "reason" in built ? built.reason : built.status,
      job_id: claims.job_id, pipelineRerun: false, customerCodeExecuted: false, executionAuthorized: false, published: false,
    };
  }
  return {
    state: "SOFTWARE_ARTIFACT_BUILD_COMPLETED",
    job_id: claims.job_id,
    source_sha256: claims.source_sha256,
    software_artifact_manifest: built.manifest,
    software_artifact_sha256: built.manifest.artifactSha256,
    software_artifact_bytes_base64: built.bytes.toString("base64"),
    software_artifact_build_receipt: built.manifest.androidBuild,
    pipelineRerun: false, customerCodeExecuted: false, executionAuthorized: false, published: false,
  };
}


/** Dispatch only the private artifact build for an existing completed job. */
export async function dispatchEnterpriseSoftwareArtifactBuildRemote(token: string, jobId: string) {
  const base = enterpriseWorkerUrl();
  if (!base) throw new EnterpriseSolutionJobUnavailable("Remote enterprise worker URL is not configured securely.");
  if (!token || token.length > 16_384 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i.test(jobId)) {
    throw new EnterpriseRemoteWorkerDispatchError(401, "WORKER_AUTHENTICATION_REQUIRED");
  }
  const endpoint = new URL("/build-artifact", base);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ job_id: jobId }),
      signal: AbortSignal.timeout(1_200_000),
      redirect: "error",
    });
  } catch {
    throw new EnterpriseSolutionJobUnavailable("Remote Android builder could not be reached; build result is unconfirmed.");
  }
  const raw = await response.text();
  if (raw.length > 64 * 1024 * 1024) throw new EnterpriseSolutionJobUnavailable("Android builder response exceeded the 64 MiB transport limit.");
  let payload: unknown;
  try { payload = JSON.parse(raw); }
  catch { throw new EnterpriseSolutionJobUnavailable("Android builder returned a non-JSON response."); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new EnterpriseSolutionJobUnavailable("Android builder response shape is invalid.");
  }
  const result = payload as Record<string, unknown>;
  if (!response.ok) {
    const state = typeof result.state === "string" ? result.state : "SOFTWARE_ARTIFACT_BUILD_BLOCKED";
    const failureStage = typeof result.failure_stage === "string" ? result.failure_stage : undefined;
    throw new EnterpriseRemoteWorkerDispatchError(response.status, state, failureStage);
  }
  if (result.job_id !== jobId || result.pipelineRerun !== false ||
      result.customerCodeExecuted !== false || result.executionAuthorized !== false || result.published !== false) {
    throw new EnterpriseSolutionJobUnavailable("Android builder response violated the artifact-only execution boundary.");
  }
  if (result.state === "SOFTWARE_ARTIFACT_BUILD_BLOCKED") return result;
  if (result.state !== "SOFTWARE_ARTIFACT_BUILD_COMPLETED" ||
      typeof result.software_artifact_bytes_base64 !== "string" ||
      typeof result.software_artifact_sha256 !== "string" ||
      !result.software_artifact_manifest || typeof result.software_artifact_manifest !== "object") {
    throw new EnterpriseSolutionJobUnavailable("Android builder response failed the private artifact contract.");
  }
  return result;
}

/**
 * Stage 22 for an already-completed (REVIEW_REQUIRED, 21/21 PASSED) job.
 * Distinct from the 21-stage lifecycle and from the Motorola-pinned artifact
 * build above: product type is classified from the persisted engineering
 * spec, generation/runtime-test/independent-verification happen in
 * stage22-product.ts, and nothing is published, deployed, or signed.
 * Gate evidence must be supplied by the caller from real gate evaluation;
 * this function never invents it (empty/non-PASSED gates => BLOCKED).
 *
 * Signed dispatch context: either the separately scoped artifact-build
 * dispatch, or the execute dispatch already verified+consumed for this exact
 * tenant/job/source in the completion path. Tenant/job/source/stage binding
 * is re-checked against persisted state either way.
 */
interface Stage22JobContext { tenantId: string; jobId: string; sourceSha256: string }

async function runStage22ForCompletedJob(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  input: { gates: Array<{ gateId: string; status: string }>; outputRoot: string;
           scope?: Stage22DatabaseScope;
           releaseAuthorization?: "AUTHORIZED" | "NOT_AUTHORIZED" | "PENDING" },
) {
  const claims = dispatch.claims;
  if (claims.scope !== "enterprise:job:artifact-build" && claims.scope !== "enterprise:job:execute") {
    throw new EnterpriseSolutionJobConflict("A signed artifact-build or execute dispatch is required for Stage 22.");
  }
  return runStage22ForJobContext(
    { tenantId: claims.tenant_id, jobId: claims.job_id, sourceSha256: claims.source_sha256 }, input);
}

async function runStage22ForJobContext(
  context: Stage22JobContext,
  input: { gates: Array<{ gateId: string; status: string }>; outputRoot: string;
           scope?: Stage22DatabaseScope;
           releaseAuthorization?: "AUTHORIZED" | "NOT_AUTHORIZED" | "PENDING" },
): Promise<
  | { status: "PASSED"; problemId: string; result: Extract<Stage22Result, { status: "PASSED" }> }
  | { status: "BLOCKED" | "FAILED"; problemId: string; reason: string; missing?: string[] }
> {
  const claims = { tenant_id: context.tenantId, job_id: context.jobId, source_sha256: context.sourceSha256 };
  const work = await loadEnterpriseWorkItem(
    { tenantId: claims.tenant_id }, claims.job_id, input.scope ?? "worker",
  );
  if (!work || String(work.job_id) !== claims.job_id ||
      (work.job_status !== "REVIEW_REQUIRED" && work.job_status !== "HUMAN_REVIEW_ACCEPTED")) {
    throw new EnterpriseSolutionJobConflict("Stage 22 requires the exact completed tenant-scoped job.");
  }
  if (work.source_sha256 !== claims.source_sha256) {
    throw new EnterpriseSolutionJobConflict("Completed job source no longer matches the signed dispatch.");
  }
  const stages = Array.isArray(work.stages) ? (work.stages as Array<Record<string, unknown>>)
    .slice().sort((a, b) => Number(a.stage_number) - Number(b.stage_number)) : [];
  if (stages.length !== 21 || stages.some((stage, index) =>
      Number(stage.stage_number) !== index + 1 || stage.status !== "PASSED")) {
    throw new EnterpriseSolutionJobConflict("Stage 22 requires all 21 original stage receipts to remain passed.");
  }
  const sourceArtifact = serializeEnterpriseSourceArtifact({
    title: String(work.title), description: String(work.description), industry: String(work.industry),
    constraints: asConstraints(work.constraints), expected_outcome: work.expected_outcome ?? null,
    engineering_spec: work.engineering_spec && typeof work.engineering_spec === "object"
      ? work.engineering_spec as Record<string, string> : null,
    supporting_documents: (work.supporting_documents ?? []) as Awaited<ReturnType<typeof loadEnterpriseProblemSupportingDocumentsForWorker>>,
  });
  if (createHash("sha256").update(sourceArtifact).digest("hex") !== claims.source_sha256) {
    throw new EnterpriseSolutionJobConflict("Original problem source no longer matches the completed job receipt.");
  }
  const problemId = String(work.problem_id);
  // Engineering spec: persisted 17 sections, or single-text extraction. Never invented.
  let spec;
  if (work.engineering_spec && typeof work.engineering_spec === "object") {
    spec = validateEnterpriseEngineeringSpec(work.engineering_spec);
  } else {
    const extracted = extractEngineeringSpecFromText(String(work.description), {
      title: String(work.title), industry: String(work.industry),
    });
    if (!extracted.ok) {
      return { status: "BLOCKED", problemId, reason: extracted.reason, missing: extracted.missing };
    }
    spec = extracted.spec;
  }
  const result = await runStage22({
    problem: engineeringSpecToUniversalProblem(spec),
    submissionId: problemId,
    upstream: {
      runId: claims.job_id, tenantId: claims.tenant_id,
      stageTraces: stages.map(stage => ({ stage: Number(stage.stage_number), status: String(stage.status) })),
      gates: input.gates,
      releaseAuthorization: input.releaseAuthorization ?? "NOT_AUTHORIZED",
      verificationRefs: [`source_sha256:${claims.source_sha256}`],
    },
    outputRoot: input.outputRoot,
  });
  if (result.status !== "PASSED") {
    return { status: result.status, problemId, reason: result.reason, missing: result.missing };
  }
  return { status: "PASSED", problemId, result };
}

export async function buildStage22ProductForCompletedJob(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  input: { gates: Array<{ gateId: string; status: string }>; outputRoot: string;
           scope?: Stage22DatabaseScope;
           releaseAuthorization?: "AUTHORIZED" | "NOT_AUTHORIZED" | "PENDING" },
) {
  const outcome = await runStage22ForCompletedJob(dispatch, input);
  if (outcome.status !== "PASSED") {
    return { state: outcome.status === "BLOCKED" ? "STAGE22_BLOCKED" : "STAGE22_FAILED",
      reason: outcome.reason, missing: outcome.missing, job_id: dispatch.claims.job_id,
      published: false, executionAuthorized: false };
  }
  const result = outcome.result;
  return {
    state: "STAGE22_PRODUCT_GENERATED_VERIFIED_LOCAL",
    job_id: dispatch.claims.job_id, problem_id: outcome.problemId,
    product_id: result.productId, product_type: result.productType,
    artifact_sha256: result.artifactSha256,
    bundle_sha256: String(result.provenance.bundleSha256),
    artifact_bytes_base64: result.artifactBytes.toString("base64"),
    provenance: result.provenance, sbom: result.sbom,
    independent_verification: result.independentVerification,
    functional_tests: result.functionalTests, security_tests: result.securityTests,
    availability: result.availability, release_authorization: result.releaseAuthorization,
    published: false, executionAuthorized: false, pipelineRerun: false,
  };
}

export interface Stage22CompletionSummary extends Stage22ProductFields {
  stage22_status: "PASSED" | "BLOCKED" | "FAILED";
  stage22_recorded: boolean;
  stage22_reason: string;
  stage22_blockers: string[];
  stage22_required: string[];
}

function stage22ProductFields(summary: Stage22CompletionSummary): Stage22ProductFields {
  return {
    productId: summary.productId, productUrl: summary.productUrl,
    productStatus: summary.productStatus, productAvailability: summary.productAvailability,
    artifactSha256: summary.artifactSha256, releaseAuthorization: summary.releaseAuthorization,
  };
}

function stage22Summary(
  status: Stage22CompletionSummary["stage22_status"],
  recorded: boolean, reason: string,
  fields: Stage22ProductFields,
  blockers: string[] = [], required: string[] = [],
): Stage22CompletionSummary {
  return {
    ...fields, stage22_status: status, stage22_recorded: recorded,
    stage22_reason: reason, stage22_blockers: blockers, stage22_required: required,
  };
}

/**
 * Stage 22 completion wiring. Invoked from the worker completion path for
 * every terminal job and again (idempotently) from the runtime completion
 * path after artifact persistence.
 *
 * - REVIEW_REQUIRED + 21/21 PASSED + Stage 6 sandbox receipt
 *   (sandbox_started=true, digest-pinned image) + Stage 14 independent
 *   attestation ID => build, verify, store, read back, record PASSED.
 * - Anything else => record Stage 22 BLOCKED with the exact blockers.
 *   Current production jobs are in this state: Stage 6 receipts have
 *   sandbox_started=false (no SOLVEX_SANDBOX_IMAGE on any service) and
 *   Stage 14 receipts have no attestation ID. They will not produce a
 *   product until a job runs with both prerequisites; see
 *   docs/stage22-phase3-pr-notes.md.
 * - Idempotent: existing PASSED row short-circuits; the
 *   (tenant_id, solution_job_id, source_sha256) unique index (migration
 *   0043) plus upserts prevent duplicates on retry/concurrency, and a
 *   BLOCKED row is upgraded in place if a later attempt is eligible.
 * - Worker-scope Stage 22 writes require the execution lease fence in the
 *   INSERT transaction. Runtime-scope reconciliation is a separate
 *   privileged control-plane path and must be selected explicitly.
 * - Never throws into the completion path and never fabricates a product:
 *   persistence failures return BLOCKED with stage22_recorded=false.
 */
export async function ensureStage22ForCompletedJob(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  options: {
    scope?: Stage22DatabaseScope;
    lease?: EnterpriseJobLeaseFence;
    job?: { status?: unknown; problem_id?: unknown; stages?: unknown } | null;
    problemId?: string;
  } = {},
): Promise<Stage22CompletionSummary> {
  return ensureStage22ForJobContext(
    { tenantId: dispatch.claims.tenant_id, jobId: dispatch.claims.job_id, sourceSha256: dispatch.claims.source_sha256 },
    options);
}

/**
 * Stage 22 after the signed independent attestation is persisted. The
 * attestation bundle requires 21/21 PASSED receipts, so this control-plane
 * (runtime scope) invocation is the first moment Stage 22 can become
 * eligible; it upgrades the BLOCKED record written at job completion.
 * Tenant identity comes only from the verified principal at the call site.
 */
export async function ensureStage22ForVerifiedJob(input: {
  tenantId: string; jobId: string;
}): Promise<Stage22CompletionSummary> {
  const job = await getEnterpriseSolutionJob({ tenantId: input.tenantId }, input.jobId, "runtime")
    .catch(() => null);
  const sourceSha256 = typeof job?.source_sha256 === "string" ? job.source_sha256 : "";
  if (!job || !/^[a-f0-9]{64}$/.test(sourceSha256)) {
    return stage22Summary("BLOCKED", false, "STAGE22_JOB_BINDING_UNAVAILABLE",
      { ...STAGE22_PRODUCT_FIELDS_ABSENT }, ["STAGE22_JOB_BINDING_UNAVAILABLE"]);
  }
  return ensureStage22ForJobContext(
    { tenantId: input.tenantId, jobId: input.jobId, sourceSha256 },
    { scope: "runtime", job, problemId: job.problem_id ? String(job.problem_id) : undefined });
}

async function ensureStage22ForJobContext(
  context: Stage22JobContext,
  options: {
    scope?: Stage22DatabaseScope;
    lease?: EnterpriseJobLeaseFence;
    job?: { status?: unknown; problem_id?: unknown; stages?: unknown } | null;
    problemId?: string;
  } = {},
): Promise<Stage22CompletionSummary> {
  const claims = { tenant_id: context.tenantId, job_id: context.jobId, source_sha256: context.sourceSha256 };
  const scope = options.scope ?? "worker";
  if (scope === "worker" && (!options.lease?.owner || !Number.isSafeInteger(options.lease.fencingToken) || options.lease.fencingToken < 1)) {
    return stage22Summary("BLOCKED", false, "STAGE22_WORKER_LEASE_FENCE_REQUIRED",
      { ...STAGE22_PRODUCT_FIELDS_ABSENT }, ["STAGE22_WORKER_LEASE_FENCE_REQUIRED"]);
  }
  try {
    const existing = await getStage22ProductForJob(
      { tenantId: claims.tenant_id }, claims.job_id, { scope },
    ).catch(() => null);
    if (existing && existing.status === "PASSED" && existing.source_sha256 === claims.source_sha256) {
      return stage22Summary("PASSED", true, "STAGE22_PRODUCT_ALREADY_RECORDED",
        projectStage22ProductFields(existing));
    }
    const job = options.job ?? await getEnterpriseSolutionJob(
      { tenantId: claims.tenant_id }, claims.job_id, scope,
    );
    const problemId = options.problemId ?? (job?.problem_id ? String(job.problem_id) : "");
    const attestation = scope === "runtime"
      ? await getEnterpriseVerifierAttestationForJob({ tenantId: claims.tenant_id }, claims.job_id).catch(() => null)
      : null;
    const eligibility = deriveStage22Eligibility({
      jobStatus: typeof job?.status === "string" ? job.status : null,
      stages: Array.isArray(job?.stages) ? job.stages as Array<Record<string, unknown>> : [],
      attestation,
      sourceSha256: claims.source_sha256,
    });
    if (!problemId) {
      return stage22Summary("BLOCKED", false, "STAGE22_PROBLEM_BINDING_UNAVAILABLE",
        { ...STAGE22_PRODUCT_FIELDS_ABSENT }, eligibility.blockers, eligibility.required);
    }
    if (!eligibility.eligible) {
      const reason = `Stage 22 blocked: ${eligibility.blockers.join("; ")}`;
      try {
        const record = await recordStage22Blocked({
          tenantId: claims.tenant_id, jobId: claims.job_id, problemId,
          sourceSha256: claims.source_sha256, status: "BLOCKED", reason,
          blockers: eligibility.blockers, required: eligibility.required, scope, leaseFence: options.lease,
        });
        return stage22Summary("BLOCKED", true, reason,
          projectStage22ProductFields(record), eligibility.blockers, eligibility.required);
      } catch (error) {
        return stage22Summary("BLOCKED", false,
          `${reason}; blocked record could not be persisted: ${safeWorkerFailureMessage(error)}`,
          { ...STAGE22_PRODUCT_FIELDS_ABSENT }, eligibility.blockers, eligibility.required);
      }
    }
    const outputRoot = await mkdtemp(path.join(tmpdir(), "solvex-stage22-"));
    const outcome = await runStage22ForJobContext(context, {
      gates: eligibility.gates, outputRoot, scope,
    });
    if (outcome.status !== "PASSED") {
      const record = await recordStage22Blocked({
        tenantId: claims.tenant_id, jobId: claims.job_id, problemId: outcome.problemId,
        sourceSha256: claims.source_sha256, status: outcome.status,
        reason: outcome.reason, blockers: outcome.missing ?? [], scope, leaseFence: options.lease,
      }).catch(() => null);
      return stage22Summary(outcome.status, record !== null, outcome.reason,
        record ? projectStage22ProductFields(record) : { ...STAGE22_PRODUCT_FIELDS_ABSENT },
        outcome.missing ?? []);
    }
    try {
      const record = await persistStage22Product({
        tenantId: claims.tenant_id, jobId: claims.job_id, problemId: outcome.problemId,
        sourceSha256: claims.source_sha256, result: outcome.result, scope, leaseFence: options.lease,
      });
      return stage22Summary("PASSED", true, "STAGE22_PRODUCT_GENERATED_VERIFIED_AND_RECORDED",
        projectStage22ProductFields(record));
    } catch (error) {
      const reason = `Stage 22 product built but persistence blocked: ${safeWorkerFailureMessage(error)}`;
      const record = await recordStage22Blocked({
        tenantId: claims.tenant_id, jobId: claims.job_id, problemId: outcome.problemId,
        sourceSha256: claims.source_sha256, status: "BLOCKED", reason,
        blockers: ["STAGE22_PERSISTENCE_BLOCKED"], scope, leaseFence: options.lease,
      }).catch(() => null);
      return stage22Summary("BLOCKED", record !== null, reason,
        record ? projectStage22ProductFields(record) : { ...STAGE22_PRODUCT_FIELDS_ABSENT },
        ["STAGE22_PERSISTENCE_BLOCKED"]);
    }
  } catch (error) {
    return stage22Summary("BLOCKED", false,
      `Stage 22 completion wiring blocked: ${safeWorkerFailureMessage(error)}`,
      { ...STAGE22_PRODUCT_FIELDS_ABSENT }, ["STAGE22_WIRING_BLOCKED"]);
  }
}


/** Lease + heartbeat around execution. Fail closed: job is started and
 * lease acquired (per-execution owner) before inner runs; contention or
 * DB error aborts dispatch. Loss cancels at next checkpoint and stage
 * writes carry the fencing predicate. Pre-0045 DB: acquire throws on
 * missing columns -> dispatch blocked (apply 0045 first), never unfenced. */
export async function dispatchEnterpriseSolutionJob(
  dispatch: VerifiedEnterpriseWorkerDispatch,
  options: { alreadyStarted?: boolean } = {},
) {
  if (!options.alreadyStarted) {
    // Validate queued state via inner's checks is bypassed; start is the
    // atomic QUEUED->RUNNING transition and throws if not queued. Source
    // binding is re-checked by inner (alreadyStarted branch).
    await startEnterpriseSolutionJob(dispatch);
  }
  const owner = `${dispatch.claims.worker_id}:${randomUUID()}`;
  const token = await acquireEnterpriseJobLease(dispatch, owner);
  if (token === null) {
    throw new EnterpriseSolutionJobConflict("Job lease held by another execution; dispatch blocked fail-closed.");
  }
  const lease: EnterpriseJobLeaseFence = { owner, fencingToken: token };
  const heartbeat = startJobHeartbeat({
    renew: () => renewEnterpriseJobLease(dispatch, owner, token),
    log: () => console.error("[SOLVEX-ENTERPRISE] job lease lost", { job_id: dispatch.claims.job_id }),
  });
  try {
    const result = await dispatchEnterpriseSolutionJobInner(dispatch,
      { alreadyStarted: true, lease, leaseLost: () => heartbeat.lost() });
    // Return the execution's fence as a claim; the control plane must match
    // it against authoritative DB state before accepting any consequential write.
    return { ...result, lease_fence: { owner: lease.owner, fencingToken: lease.fencingToken } };
  } finally { heartbeat.stop(); }
}

/** Reaper + Stage 22 reconciler sweep. Degraded-never-crash, no secrets
 * in logs. Reaped jobs get a Stage 22 BLOCKED record via the reconciler
 * candidate list on this or the next sweep. */
export async function runJobMaintenanceSweep(): Promise<{ reaped: number; reconciled: number; degraded: boolean }> {
  try {
    const reaped = await reapExpiredEnterpriseSolutionJobs(50);
    const candidates = await listStage22ReconcileCandidates(50);
    let reconciled = 0, degradedCount = 0;
    for (const c of candidates) {
      const r = await ensureStage22ForVerifiedJob({ tenantId: c.tenantId, jobId: c.jobId }).catch(() => null);
      if (r?.stage22_recorded) reconciled += 1; else degradedCount += 1;
    }
    if (reaped.length || reconciled) {
      console.log("[SOLVEX-ENTERPRISE] job maintenance sweep", { reaped: reaped.length, reconciled });
    }
    return { reaped: reaped.length, reconciled, degraded: degradedCount > 0 };
  } catch (error) {
    console.error("[SOLVEX-ENTERPRISE] job maintenance sweep degraded",
      { error_name: error instanceof Error ? error.name : "UnknownError" });
    return { reaped: 0, reconciled: 0, degraded: true };
  }
}

export function startJobMaintenanceLoop(intervalMs = 5 * 60_000): { stop: () => void } {
  let inFlight = false;
  const tick = () => { if (inFlight) return; inFlight = true; void runJobMaintenanceSweep().finally(() => { inFlight = false; }); };
  const timer = setInterval(tick, intervalMs); timer.unref?.();
  tick();
  return { stop: () => clearInterval(timer) };
}

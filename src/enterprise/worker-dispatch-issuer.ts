import { createHash, randomBytes, sign } from "node:crypto";
import {
  serializeEnterpriseWorkerDispatchClaims,
  type EnterpriseWorkerDispatchClaims,
} from "./worker-boundary.js";
import { serializeEnterpriseSourceArtifact } from "./solution-jobs.js";

export interface EnterpriseWorkerDispatchWorkItem {
  job_id: string;
  job_status: string;
  title: string;
  description: string;
  industry: string;
  constraints: unknown;
  expected_outcome?: string | null;
  engineering_spec?: Record<string, string> | null;
  supporting_documents?: Array<{ id: string; problemId: string; filename: string; mimeType: string; sizeBytes: number; sha256: string; extractionStatus: string; extractedSha256: string | null }>;
  source_sha256?: string;
  stages?: Array<{ stage_number: number; status: string }>;
  existingSoftwareArtifact?: boolean;
}

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`Worker dispatch issuer configuration is missing: ${name}`);
  return value;
}

/**
 * Sign a short-lived, tenant/job/source-bound dispatch in the trusted Kinetic
 * control plane. The private key must never be configured on the worker.
 */
export function createEnterpriseWorkerDispatchToken(input: {
  tenantId: string;
  jobId: string;
  workItem: EnterpriseWorkerDispatchWorkItem;
}): { token: string; claims: Readonly<EnterpriseWorkerDispatchClaims> } {
  if (!input.tenantId || input.tenantId.length > 128) throw new Error("Tenant identity is invalid.");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.jobId)) {
    throw new Error("Solution job identity is invalid.");
  }
  if (input.workItem.job_status !== "QUEUED" || input.workItem.job_id !== input.jobId) {
    throw new Error("Only the exact queued tenant-scoped job can be dispatched.");
  }

  const workerId = required("SOLVEX_ENTERPRISE_WORKER_ID");
  const workerProfile = required("SOLVEX_ENTERPRISE_WORKER_PROFILE");
  const issuer = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER");
  const audience = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE");
  const kid = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID");
  const policySha256 = required("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256").toLowerCase();
  const privateKeyPem = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY");

  if (!/^\S+@sha256:[a-f0-9]{64}$/i.test(workerProfile)) throw new Error("Worker profile must be an immutable image digest.");
  if (!/^[a-f0-9]{64}$/.test(policySha256)) throw new Error("Sandbox policy digest must be SHA-256.");
  if (kid.length > 128 || issuer.length > 256 || audience.length > 256) throw new Error("Dispatch issuer configuration exceeds limits.");

  const constraints = Array.isArray(input.workItem.constraints)
    ? input.workItem.constraints.filter((item): item is string => typeof item === "string")
    : [];
  const source = serializeEnterpriseSourceArtifact({
    title: String(input.workItem.title),
    description: String(input.workItem.description),
    industry: String(input.workItem.industry || "business"),
    constraints,
    expected_outcome: input.workItem.expected_outcome ?? null,
    engineering_spec: input.workItem.engineering_spec ?? null,
    supporting_documents: input.workItem.supporting_documents ?? [],
  });
  const now = Math.floor(Date.now() / 1000);
  const claims: EnterpriseWorkerDispatchClaims = {
    v: 1,
    iss: issuer,
    aud: audience,
    sub: workerId,
    scope: "enterprise:job:execute",
    tenant_id: input.tenantId,
    job_id: input.jobId,
    worker_id: workerId,
    worker_profile: workerProfile,
    execution_profile: "TENANT_ISOLATED_NO_SIDE_EFFECTS_V1",
    sandbox_policy_sha256: policySha256,
    source_sha256: createHash("sha256").update(source).digest("hex"),
    nonce: randomBytes(32).toString("base64url"),
    iat: now,
    exp: now + 120,
    kid,
  };
  const payload = Buffer.from(serializeEnterpriseWorkerDispatchClaims(claims), "utf8");
  let signature: Buffer;
  try {
    signature = sign(null, payload, privateKeyPem);
  } catch {
    throw new Error("Dispatch signing key is invalid; worker dispatch is blocked.");
  }
  if (signature.length !== 64) throw new Error("Dispatch signing key is not Ed25519.");
  return {
    token: `${payload.toString("base64url")}.${signature.toString("base64url")}`,
    claims: Object.freeze({ ...claims }),
  };
}

/** Issue a one-time token to build a private artifact after the original 21-stage job has completed. */
export function createEnterpriseArtifactBuildDispatchToken(input: {
  tenantId: string;
  jobId: string;
  workItem: EnterpriseWorkerDispatchWorkItem;
}): { token: string; claims: Readonly<EnterpriseWorkerDispatchClaims> } {
  if (!input.tenantId || input.tenantId.length > 128) throw new Error("Tenant identity is invalid.");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.jobId)) throw new Error("Solution job identity is invalid.");
  const stages = input.workItem.stages ?? [];
  if (input.workItem.job_status !== "REVIEW_REQUIRED" || input.workItem.job_id !== input.jobId ||
      stages.length !== 21 || stages.some((stage, index) => stage.stage_number !== index + 1 || stage.status !== "PASSED") ||
      input.workItem.existingSoftwareArtifact === true) {
    throw new Error("Artifact build requires this exact completed 21-stage job and no existing artifact.");
  }
  const target = [input.workItem.title, input.workItem.description, input.workItem.industry].join("\n");
  if (!/motorola/i.test(target) || !/xt2417-1/i.test(target) || !/android/i.test(target) ||
      !/arm64/i.test(target) || !/solvex-native android terminal/i.test(target)) {
    throw new Error("Completed job is not the pinned Motorola SOLVEX Android target.");
  }
  const workerId = required("SOLVEX_ENTERPRISE_WORKER_ID");
  const workerProfile = required("SOLVEX_ENTERPRISE_WORKER_PROFILE");
  const issuer = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER");
  const audience = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE");
  const kid = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID");
  const policySha256 = required("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256").toLowerCase();
  const privateKeyPem = required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY");
  if (!/^\S+@sha256:[a-f0-9]{64}$/i.test(workerProfile) || !/^[a-f0-9]{64}$/.test(policySha256) ||
      kid.length > 128 || issuer.length > 256 || audience.length > 256) throw new Error("Artifact dispatch issuer configuration is invalid.");
  const constraints = Array.isArray(input.workItem.constraints) ? input.workItem.constraints.filter((item): item is string => typeof item === "string") : [];
  const source = serializeEnterpriseSourceArtifact({
    title: String(input.workItem.title), description: String(input.workItem.description),
    industry: String(input.workItem.industry || "business"), constraints,
    expected_outcome: input.workItem.expected_outcome ?? null,
    engineering_spec: input.workItem.engineering_spec ?? null,
    supporting_documents: input.workItem.supporting_documents ?? [],
  });
  const sourceSha256 = createHash("sha256").update(source).digest("hex");
  if (input.workItem.source_sha256 !== sourceSha256) throw new Error("Completed job source digest no longer matches its original submission.");
  const now = Math.floor(Date.now() / 1000);
  const claims: EnterpriseWorkerDispatchClaims = {
    v: 1, iss: issuer, aud: audience, sub: workerId, scope: "enterprise:job:artifact-build",
    tenant_id: input.tenantId, job_id: input.jobId, worker_id: workerId, worker_profile: workerProfile,
    execution_profile: "TENANT_ISOLATED_NO_SIDE_EFFECTS_V1", sandbox_policy_sha256: policySha256,
    source_sha256: sourceSha256, nonce: randomBytes(32).toString("base64url"), iat: now, exp: now + 120, kid,
  };
  const payload = Buffer.from(serializeEnterpriseWorkerDispatchClaims(claims), "utf8");
  let signature: Buffer;
  try { signature = sign(null, payload, privateKeyPem); }
  catch { throw new Error("Artifact dispatch signing key is invalid; build is blocked."); }
  if (signature.length !== 64) throw new Error("Artifact dispatch signing key is not Ed25519.");
  return { token: `${payload.toString("base64url")}.${signature.toString("base64url")}`, claims: Object.freeze({ ...claims }) };
}

import { createHash } from "node:crypto";
import { createS3EnterpriseArtifactStore, type EnterpriseArtifactStore } from "./artifact-store";
import {
  enterpriseEvidenceBundleSha256,
  getEnterpriseEvidenceBundleForVerifier,
} from "./solution-jobs";
import { verifyEnterpriseEvidenceIntegrity, type EnterpriseIndependentIntegrityResult } from "./independent-verifier";

export interface EnterpriseVerifierEvidenceBundle {
  tenant_id: string;
  job_id: string;
  worker_id: string;
  worker_profile: string;
  source_sha256: string;
  artifact: {
    object_key: string;
    artifact_sha256: string;
    size_bytes: number;
  };
  stages: Array<{
    stage_number: number;
    status: string;
    duration_ms: number;
    source_sha256: string;
    customer_evidence: Record<string, unknown>;
    reason?: string | null;
  }>;
}

export interface EnterpriseVerifierRunResult {
  state: "INTEGRITY_VALID_REVIEW_REQUIRED" | "BLOCKED";
  jobId: string;
  tenantId: string;
  integrity: EnterpriseIndependentIntegrityResult;
}

/**
 * Orchestrates the verifier's independent read path. The verifier loads the
 * tenant-bound control-plane bundle, fetches the original bytes using its own
 * read-only artifact-store adapter, recomputes the source hash and receipt hash,
 * and never trusts a worker-supplied aggregate digest.
 */
export async function executeIndependentEnterpriseVerification(input: {
  bundle: EnterpriseVerifierEvidenceBundle;
  verifierId: string;
  verifierProfile: string;
  artifactStore: Pick<EnterpriseArtifactStore, "get">;
}): Promise<EnterpriseVerifierRunResult> {
  const { bundle } = input;
  const blocked = (reason: string): EnterpriseVerifierRunResult => ({
    state: "BLOCKED",
    jobId: typeof bundle?.job_id === "string" ? bundle.job_id : "",
    tenantId: typeof bundle?.tenant_id === "string" ? bundle.tenant_id : "",
    integrity: {
      state: "BLOCKED", sourceSha256: "", evidenceBundleSha256: "",
      verifiedStages: 0, verifierId: input?.verifierId ?? "", reason,
    },
  });
  if (!bundle || !bundle.tenant_id || !bundle.job_id || !bundle.worker_id ||
      !bundle.worker_profile || !bundle.source_sha256 || !bundle.artifact?.object_key ||
      !bundle.artifact.artifact_sha256 || !Number.isSafeInteger(bundle.artifact.size_bytes) ||
      bundle.artifact.size_bytes < 1 || bundle.artifact.size_bytes > 20 * 1024 * 1024) {
    return blocked("Verifier evidence bundle metadata is incomplete or outside its size bounds.");
  }
  if (bundle.artifact.artifact_sha256 !== bundle.source_sha256) {
    return blocked("Persisted artifact digest does not match the job source digest.");
  }
  if (!Array.isArray(bundle.stages) || bundle.stages.length !== 21) {
    return blocked("Verifier requires exactly 21 persisted stage receipts.");
  }

  let source: Buffer;
  try {
    source = await input.artifactStore.get({
      tenantId: bundle.tenant_id,
      objectKey: bundle.artifact.object_key,
      expectedSha256: bundle.artifact.artifact_sha256,
    });
  } catch {
    return blocked("Tenant-scoped source artifact retrieval or storage integrity validation failed.");
  }
  if (source.length !== bundle.artifact.size_bytes) {
    return blocked("Retrieved source artifact size does not match committed metadata.");
  }

  const receipts = bundle.stages.map(stage => ({
    stageNumber: stage.stage_number,
    status: stage.status,
    durationMs: stage.duration_ms,
    sourceSha256: stage.source_sha256,
    customerEvidence: stage.customer_evidence,
    ...(stage.reason ? { reason: stage.reason } : {}),
  }));
  let expectedEvidenceBundleSha256: string;
  try {
    expectedEvidenceBundleSha256 = enterpriseEvidenceBundleSha256(receipts);
  } catch {
    return blocked("Persisted stage evidence is malformed and cannot be canonicalized.");
  }
  const integrity = verifyEnterpriseEvidenceIntegrity({
    source,
    expectedSourceSha256: bundle.source_sha256,
    expectedEvidenceBundleSha256,
    workerId: bundle.worker_id,
    verifierId: input.verifierId,
    workerProfile: bundle.worker_profile,
    verifierProfile: input.verifierProfile,
    receipts,
  });
  return {
    state: integrity.state,
    jobId: bundle.job_id,
    tenantId: bundle.tenant_id,
    integrity,
  };
}

/** Production control-plane adapter. Its verifier DB and artifact-store credentials
 * must be separate from the worker's credentials and unavailable to worker sandboxes. */
export async function runIndependentEnterpriseVerification(
  principal: { tenantId: string },
  jobId: string,
): Promise<EnterpriseVerifierRunResult> {
  const verifierId = process.env.SOLVEX_ENTERPRISE_VERIFIER_ID?.trim();
  const verifierProfile = process.env.SOLVEX_ENTERPRISE_VERIFIER_PROFILE?.trim();
  if (!verifierId || !verifierProfile) {
    throw new Error("Independent verifier identity and immutable image profile are not configured; verification is blocked.");
  }
  const { bundle } = await getEnterpriseEvidenceBundleForVerifier(principal, jobId);
  const artifactStore = createS3EnterpriseArtifactStore();
  return executeIndependentEnterpriseVerification({
    bundle: bundle as unknown as EnterpriseVerifierEvidenceBundle,
    verifierId,
    verifierProfile,
    artifactStore,
  });
}

export function enterpriseSourceSha256(source: Uint8Array): string {
  return createHash("sha256").update(source).digest("hex");
}

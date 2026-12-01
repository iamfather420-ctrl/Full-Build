import { createHash } from "node:crypto";
import { assertVerifiedEnterpriseWorkerDispatch, type VerifiedEnterpriseWorkerDispatch } from "./worker-boundary.js";
import {
  ENTERPRISE_ARTIFACT_MAX_BYTES,
  type EnterpriseArtifactContentType,
  type EnterpriseArtifactStore,
  type StoredEnterpriseArtifact,
} from "./artifact-store.js";

export interface EnterpriseArtifactMetadata {
  tenantId: string;
  jobId: string;
  workerId: string;
  sourceSha256: string;
  objectKey: string;
  storageProfile: string;
  artifactSha256: string;
  contentType: EnterpriseArtifactContentType;
  sizeBytes: number;
}

export class EnterpriseArtifactPersistenceConflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnterpriseArtifactPersistenceConflict";
  }
}

/**
 * Stores only the exact source bytes bound to a cryptographically verified dispatch.
 * The metadata callback must commit the returned object identity under the same
 * tenant/job/worker/source binding. A failed metadata commit is never reported as
 * success; the private object must be reconciled before the job can proceed.
 */
export async function persistEnterpriseJobArtifact(input: {
  dispatch: VerifiedEnterpriseWorkerDispatch;
  content: Uint8Array;
  contentType: EnterpriseArtifactContentType;
  store: Pick<EnterpriseArtifactStore, "put">;
  persistMetadata: (metadata: EnterpriseArtifactMetadata) => Promise<boolean>;
}): Promise<StoredEnterpriseArtifact> {
  const claims = assertVerifiedEnterpriseWorkerDispatch(input.dispatch);
  const content = Buffer.from(input.content);
  if (content.length < 1 || content.length > ENTERPRISE_ARTIFACT_MAX_BYTES) {
    throw new TypeError("Enterprise source artifact must be between 1 byte and 20 MiB.");
  }

  const sourceSha256 = createHash("sha256").update(content).digest("hex");
  if (sourceSha256 !== claims.source_sha256) {
    throw new EnterpriseArtifactPersistenceConflict(
      "Source artifact digest does not match the signed worker dispatch; storage was not attempted.",
    );
  }

  const expectedObjectPrefix = `tenant-${createHash("sha256").update(claims.tenant_id).digest("hex").slice(0, 32)}/jobs/${claims.job_id}/artifacts/`;
  const stored = await input.store.put({
    tenantId: claims.tenant_id,
    jobId: claims.job_id,
    content,
    contentType: input.contentType,
  });
  if (stored.artifactSha256 !== sourceSha256 ||
      stored.sizeBytes !== content.length ||
      stored.contentType !== input.contentType ||
      typeof stored.objectKey !== "string" ||
      stored.objectKey.length > 512 ||
      !stored.objectKey.startsWith(expectedObjectPrefix) ||
      stored.objectKey.startsWith("/") ||
      stored.objectKey.includes("..") ||
      stored.objectKey.includes("\\") ||
      typeof stored.storageProfile !== "string" ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(stored.storageProfile)) {
    throw new EnterpriseArtifactPersistenceConflict(
      "Artifact store returned metadata that does not match the signed source artifact.",
    );
  }

  const metadata: EnterpriseArtifactMetadata = {
    tenantId: claims.tenant_id,
    jobId: claims.job_id,
    workerId: claims.worker_id,
    sourceSha256,
    objectKey: stored.objectKey,
    storageProfile: stored.storageProfile,
    artifactSha256: stored.artifactSha256,
    contentType: stored.contentType,
    sizeBytes: stored.sizeBytes,
  };
  const committed = await input.persistMetadata(metadata);
  if (!committed) {
    throw new EnterpriseArtifactPersistenceConflict(
      "Private object storage succeeded but artifact metadata was not committed; the job remains blocked pending reconciliation.",
    );
  }
  return stored;
}

import { randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";
import { createS3EnterpriseArtifactStore } from "./artifact-store.js";
import type { VerifiedEnterpriseWorkerDispatch } from "./worker-boundary.js";
import {
  validateSoftwareArtifactManifest,
  verifySoftwareArtifactBytes,
  type SoftwareArtifactManifest,
} from "./software-artifact-contract.js";

export class SoftwareArtifactPersistenceBlocked extends Error {
  constructor(message: string) { super(message); this.name = "SoftwareArtifactPersistenceBlocked"; }
}

export function assertSoftwareArtifactDispatchBinding(
  manifest: SoftwareArtifactManifest,
  dispatch: VerifiedEnterpriseWorkerDispatch,
): void {
  const claims = dispatch.claims;
  if (manifest.tenantId !== claims.tenant_id ||
      manifest.solutionJobId.toLowerCase() !== claims.job_id.toLowerCase() ||
      manifest.sourceSha256 !== claims.source_sha256) {
    throw new SoftwareArtifactPersistenceBlocked("Artifact manifest does not match the signed tenant, job, and source binding.");
  }
}

/**
 * Stores a typed artifact as a private candidate only. This function does not
 * run customer code, attest the artifact, grant execution authority, or publish it.
 * The caller must supply a branded dispatch returned by signature verification.
 */
export async function persistEnterpriseSoftwareArtifactCandidate(input: {
  dispatch: VerifiedEnterpriseWorkerDispatch;
  manifestInput: unknown;
  bytes: Uint8Array;
  leaseFence: { owner: string; fencingToken: number };
}) {
  const { dispatch, bytes, leaseFence } = input;
  if (!leaseFence?.owner || !Number.isSafeInteger(leaseFence.fencingToken) || leaseFence.fencingToken < 1) {
    throw new SoftwareArtifactPersistenceBlocked("A valid lease fence is required to persist a software artifact.");
  }
  const validation = validateSoftwareArtifactManifest(input.manifestInput);
  if (!validation.valid || !validation.manifest) {
    throw new SoftwareArtifactPersistenceBlocked(`Artifact manifest rejected: ${validation.errors.join(", ")}.`);
  }
  const manifest = validation.manifest;
  assertSoftwareArtifactDispatchBinding(manifest, dispatch);
  const integrity = verifySoftwareArtifactBytes(manifest, bytes);
  if (!integrity.verified) {
    throw new SoftwareArtifactPersistenceBlocked("Artifact bytes do not match the manifest digest and size.");
  }
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL?.trim();
  if (!url) throw new SoftwareArtifactPersistenceBlocked("Enterprise runtime database credential is unavailable.");
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url);
  const claims = dispatch.claims;
  const eligible = await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`,
    sql`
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
         AND j.lease_owner = ${leaseFence.owner}
         AND j.lease_fencing_token = ${leaseFence.fencingToken}
         AND j.lease_expires_at > NOW()
         AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
               WHERE s.tenant_id = j.tenant_id
                 AND s.solution_job_id = j.id
                 AND s.status = 'PASSED'
                 AND s.source_sha256 = j.source_sha256) = 21
         AND NOT EXISTS (
           SELECT 1 FROM solvex_enterprise.solution_job_software_artifacts a
            WHERE a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
         )
    `,
  );
  if (eligible.length !== 1) {
    throw new SoftwareArtifactPersistenceBlocked("Only a completed, signed 21-stage job without an existing software artifact can be stored.");
  }

  const contentType = manifest.contentType;
  const stored = await createS3EnterpriseArtifactStore().put({
    tenantId: claims.tenant_id,
    jobId: claims.job_id,
    content: bytes,
    contentType,
  });
  if (stored.artifactSha256 !== manifest.artifactSha256 || stored.sizeBytes !== manifest.sizeBytes) {
    throw new SoftwareArtifactPersistenceBlocked("Private object storage returned a digest or size mismatch.");
  }

  const rows = await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${claims.tenant_id}, true)`,
    sql`
      WITH tenant_context AS MATERIALIZED (
        SELECT set_config('app.tenant_id', ${claims.tenant_id}, true) AS tenant_id
      ),
      locked_job AS MATERIALIZED (
        SELECT j.tenant_id, j.id
          FROM solvex_enterprise.solution_jobs j
          CROSS JOIN tenant_context
         WHERE j.tenant_id = tenant_context.tenant_id
           AND j.id = ${claims.job_id}::uuid
           AND j.status = 'REVIEW_REQUIRED'
           AND j.worker_id = ${claims.worker_id}
           AND j.source_sha256 = ${claims.source_sha256}
           AND j.lease_owner = ${leaseFence.owner}
           AND j.lease_fencing_token = ${leaseFence.fencingToken}
           AND j.lease_expires_at > NOW()
           AND (SELECT count(*) FROM solvex_enterprise.solution_job_stage_evidence s
                 WHERE s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
                   AND s.status = 'PASSED' AND s.source_sha256 = j.source_sha256) = 21
         FOR UPDATE OF j
      ),
      inserted AS (
        INSERT INTO solvex_enterprise.solution_job_software_artifacts
          (id, tenant_id, solution_job_id, artifact_id, manifest, object_key,
           storage_profile, artifact_sha256, content_type, size_bytes, created_by)
        SELECT ${randomUUID()}::uuid, j.tenant_id, j.id, ${manifest.artifactId}::uuid,
               ${JSON.stringify(manifest)}::jsonb, ${stored.objectKey},
               ${stored.storageProfile}, ${stored.artifactSha256},
               ${stored.contentType}, ${stored.sizeBytes}, ${claims.worker_id}
          FROM locked_job j
        ON CONFLICT DO NOTHING
        RETURNING id
      )
      SELECT id FROM inserted
    `,
  );
  if (rows.length !== 1) {
    throw new SoftwareArtifactPersistenceBlocked("Artifact metadata was not committed under the signed job boundary.");
  }
  return {
    artifactId: manifest.artifactId,
    tenantId: claims.tenant_id,
    jobId: claims.job_id,
    artifactSha256: stored.artifactSha256,
    sizeBytes: stored.sizeBytes,
    storageProfile: stored.storageProfile,
    state: "PRIVATE_CANDIDATE" as const,
    verified: false as const,
    executionAuthorized: false as const,
    published: false as const,
  };
}

import assert from "node:assert/strict";
import testCase from "node:test";
import { assertSoftwareArtifactDispatchBinding, SoftwareArtifactPersistenceBlocked } from "./software-artifact-persistence.js";
import type { VerifiedEnterpriseWorkerDispatch } from "./worker-boundary.js";
import type { SoftwareArtifactManifest } from "./software-artifact-contract.js";

const claims = {
  v: 1 as const, iss: "issuer", aud: "audience", sub: "worker-1",
  scope: "enterprise:job:execute" as const, tenant_id: "tenant-a",
  job_id: "b9a8c7d6-e5f4-4a3b-8c2d-1e0f9a8b7c6d", worker_id: "worker-1",
  worker_profile: "builder@sha256:" + "c".repeat(64),
  execution_profile: "TENANT_ISOLATED_NO_SIDE_EFFECTS_V1" as const,
  sandbox_policy_sha256: "d".repeat(64), source_sha256: "a".repeat(64),
  nonce: "n".repeat(32), iat: 1, exp: 2, kid: "key-1",
};
const dispatch = { claims } as unknown as VerifiedEnterpriseWorkerDispatch;
const manifest = {
  schemaVersion: 1, artifactId: "8a3a2b14-3a0e-4b6a-9a7a-0d7f0c8f9a11",
  tenantId: "tenant-a", solutionJobId: claims.job_id, kind: "web_app",
  target: "browser", format: "zip", displayName: "Portal", version: "1.0.0",
  sourceSha256: claims.source_sha256, buildRecipeSha256: "b".repeat(64),
  artifactSha256: "e".repeat(64), sizeBytes: 4, contentType: "application/zip",
  createdAt: "2026-12-22T12:00:00.000Z",
} as SoftwareArtifactManifest;

testCase("accepts artifact manifest bound to signed tenant, job, and source", () => {
  assert.doesNotThrow(() => assertSoftwareArtifactDispatchBinding(manifest, dispatch));
});
testCase("rejects cross-tenant artifact manifest", () => {
  assert.throws(() => assertSoftwareArtifactDispatchBinding({ ...manifest, tenantId: "tenant-b" }, dispatch), SoftwareArtifactPersistenceBlocked);
});
testCase("rejects artifact manifest bound to another job", () => {
  assert.throws(() => assertSoftwareArtifactDispatchBinding({ ...manifest, solutionJobId: "11111111-1111-4111-8111-111111111111" }, dispatch), SoftwareArtifactPersistenceBlocked);
});
testCase("rejects artifact manifest bound to another source digest", () => {
  assert.throws(() => assertSoftwareArtifactDispatchBinding({ ...manifest, sourceSha256: "f".repeat(64) }, dispatch), SoftwareArtifactPersistenceBlocked);
});

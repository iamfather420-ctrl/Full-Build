import { createHash } from "node:crypto";

/**
 * A generated JIT deliverable is a different object from the signed problem source.
 * This contract deliberately does not accept source-artifact digests as deliverables.
 */
export type JitDeliverableContentType = "application/zip" | "application/octet-stream";
export type JitDeliverableKind = "JIT_SOFTWARE_PACKAGE";

export interface JitDeliverableManifest {
  schemaVersion: 1;
  kind: JitDeliverableKind;
  tenantId: string;
  jobId: string;
  sourceSha256: string;
  artifactSha256: string;
  contentType: JitDeliverableContentType;
  sizeBytes: number;
  createdAt: string;
}

export interface JitLifecycleAuthority {
  tenantId: string;
  jobId: string;
  artifactSha256: string;
  sandboxExecutionApproved: boolean;
  productionDeploymentApproved: boolean;
  entitlementActive: boolean;
}

export class JitDeliverableContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JitDeliverableContractError";
  }
}

const DIGEST = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const JIT_DELIVERABLE_MAX_BYTES = 20 * 1024 * 1024;

export function sha256JitDeliverable(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > JIT_DELIVERABLE_MAX_BYTES) {
    throw new JitDeliverableContractError("JIT deliverable must contain 1 byte through 20 MiB.");
  }
  return createHash("sha256").update(bytes).digest("hex");
}

/** Build metadata only after the generated package bytes exist and have been hashed. */
export function createJitDeliverableManifest(input: {
  tenantId: string;
  jobId: string;
  sourceSha256: string;
  bytes: Uint8Array;
  contentType: JitDeliverableContentType;
  createdAt?: string;
}): JitDeliverableManifest {
  if (!input.tenantId || input.tenantId.length > 128) {
    throw new JitDeliverableContractError("Tenant identity is invalid.");
  }
  if (!UUID.test(input.jobId)) throw new JitDeliverableContractError("Job identity must be a UUID.");
  if (!DIGEST.test(input.sourceSha256)) throw new JitDeliverableContractError("Source digest must be SHA-256.");
  if (input.contentType !== "application/zip" && input.contentType !== "application/octet-stream") {
    throw new JitDeliverableContractError("Only packaged JIT software content types are accepted.");
  }
  const artifactSha256 = sha256JitDeliverable(input.bytes);
  const createdAt = input.createdAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(createdAt))) throw new JitDeliverableContractError("Manifest timestamp is invalid.");
  return {
    schemaVersion: 1,
    kind: "JIT_SOFTWARE_PACKAGE",
    tenantId: input.tenantId,
    jobId: input.jobId.toLowerCase(),
    sourceSha256: input.sourceSha256,
    artifactSha256,
    contentType: input.contentType,
    sizeBytes: input.bytes.byteLength,
    createdAt,
  };
}

/** Recompute the digest at every storage/transfer boundary; metadata alone is not proof. */
export function assertJitDeliverableBytes(
  manifest: JitDeliverableManifest,
  bytes: Uint8Array,
  expected: { tenantId: string; jobId: string },
): void {
  if (manifest.schemaVersion !== 1 || manifest.kind !== "JIT_SOFTWARE_PACKAGE") {
    throw new JitDeliverableContractError("Unsupported deliverable manifest.");
  }
  if (manifest.tenantId !== expected.tenantId || manifest.jobId !== expected.jobId.toLowerCase()) {
    throw new JitDeliverableContractError("Deliverable tenant/job binding mismatch.");
  }
  if (!DIGEST.test(manifest.sourceSha256) || !DIGEST.test(manifest.artifactSha256)) {
    throw new JitDeliverableContractError("Deliverable manifest digest is invalid.");
  }
  if (manifest.sizeBytes !== bytes.byteLength || sha256JitDeliverable(bytes) !== manifest.artifactSha256) {
    throw new JitDeliverableContractError("Deliverable bytes do not match the registered digest and size.");
  }
}

/**
 * Sandbox execution requires entitlement plus approval for this exact package.
 * Production deployment always requires a separate approval; sandbox approval
 * and purchase/entitlement are never promoted into production authority.
 */
export function assertJitExecutionAuthority(
  authority: JitLifecycleAuthority,
  target: "SANDBOX" | "PRODUCTION",
  expected: { tenantId: string; jobId: string; artifactSha256: string },
): void {
  if (authority.tenantId !== expected.tenantId ||
      authority.jobId !== expected.jobId ||
      authority.artifactSha256 !== expected.artifactSha256) {
    throw new JitDeliverableContractError("Execution authority does not match the exact tenant/job/artifact.");
  }
  if (!authority.entitlementActive) throw new JitDeliverableContractError("Active entitlement is required.");
  if (target === "SANDBOX" && !authority.sandboxExecutionApproved) {
    throw new JitDeliverableContractError("Explicit approval for this artifact's sandbox execution is required.");
  }
  if (target === "PRODUCTION" && !authority.productionDeploymentApproved) {
    throw new JitDeliverableContractError("Separate production deployment approval is required.");
  }
}

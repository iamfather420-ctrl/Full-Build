import assert from "node:assert/strict";
import test from "node:test";
import {
  assertJitDeliverableBytes,
  assertJitExecutionAuthority,
  createJitDeliverableManifest,
  JitDeliverableContractError,
} from "./jit-deliverable-contract.js";

const tenantId = "tenant-contract-test";
const jobId = "123e4567-e89b-42d3-a456-426614174000";
const sourceSha256 = "a".repeat(64);
const bytes = Buffer.from("generated package bytes");
const manifest = () => createJitDeliverableManifest({
  tenantId, jobId, sourceSha256, bytes, contentType: "application/zip",
  createdAt: "2026-12-09T12:00:00.000Z",
});

test("JIT deliverable has a digest distinct from the source-problem digest", () => {
  const value = manifest();
  assert.equal(value.sourceSha256, sourceSha256);
  assert.notEqual(value.artifactSha256, value.sourceSha256);
  assert.equal(value.kind, "JIT_SOFTWARE_PACKAGE");
  assertJitDeliverableBytes(value, bytes, { tenantId, jobId });
});

test("JIT deliverable rejects tenant/job substitution and byte tampering", () => {
  const value = manifest();
  assert.throws(() => assertJitDeliverableBytes(value, bytes, { tenantId: "other-tenant", jobId }), JitDeliverableContractError);
  assert.throws(() => assertJitDeliverableBytes(value, Buffer.from("tampered"), { tenantId, jobId }), JitDeliverableContractError);
});

test("sandbox approval cannot authorize production deployment", () => {
  const value = manifest();
  const authority = {
    tenantId, jobId, artifactSha256: value.artifactSha256,
    entitlementActive: true, sandboxExecutionApproved: true,
    productionDeploymentApproved: false,
  };
  assert.doesNotThrow(() => assertJitExecutionAuthority(authority, "SANDBOX", {
    tenantId, jobId, artifactSha256: value.artifactSha256,
  }));
  assert.throws(() => assertJitExecutionAuthority(authority, "PRODUCTION", {
    tenantId, jobId, artifactSha256: value.artifactSha256,
  }), /Separate production deployment approval/);
});

test("purchase entitlement alone does not authorize sandbox execution", () => {
  const value = manifest();
  assert.throws(() => assertJitExecutionAuthority({
    tenantId, jobId, artifactSha256: value.artifactSha256,
    entitlementActive: true, sandboxExecutionApproved: false,
    productionDeploymentApproved: false,
  }, "SANDBOX", { tenantId, jobId, artifactSha256: value.artifactSha256 }),
  /Explicit approval/);
});

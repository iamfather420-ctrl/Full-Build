import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { createEnterpriseArtifactBuildDispatchToken, createEnterpriseWorkerDispatchToken } from "./worker-dispatch-issuer.js";
import { serializeEnterpriseSourceArtifact } from "./solution-jobs.js";
import { verifyEnterpriseWorkerDispatch } from "./worker-boundary.js";

const JOB = "123e4567-e89b-42d3-a456-426614174000";

test("trusted control plane signs a short-lived dispatch bound to exact tenant, job, source and worker image", async () => {
  const pair = generateKeyPairSync("ed25519");
  const privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const keys = {
    SOLVEX_ENTERPRISE_WORKER_ID: "worker-test",
    SOLVEX_ENTERPRISE_WORKER_PROFILE: `registry.example/solvex/worker@sha256:${"a".repeat(64)}`,
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER: "https://kinetic.example/dispatch",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE: "solvex-enterprise-worker",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID: "test-key",
    SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256: "c".repeat(64),
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY: privatePem,
  } as const;
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(keys)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    const issued = createEnterpriseWorkerDispatchToken({
      tenantId: "tenant-test",
      jobId: JOB,
      workItem: {
        job_id: JOB,
        job_status: "QUEUED",
        title: "Test problem",
        description: "Verify signed dispatch",
        industry: "software",
        constraints: ["no external side effects"],
        supporting_documents: [{ id: "223e4567-e89b-42d3-a456-426614174000", problemId: "323e4567-e89b-42d3-a456-426614174000", filename: "runbook.txt", mimeType: "text/plain", sizeBytes: 128, sha256: "d".repeat(64), extractionStatus: "EXTRACTED", extractedSha256: "e".repeat(64) }],
      },
    });
    const changedDocument = createEnterpriseWorkerDispatchToken({
      tenantId: "tenant-test",
      jobId: JOB,
      workItem: {
        job_id: JOB, job_status: "QUEUED", title: "Test problem", description: "Verify signed dispatch",
        industry: "software", constraints: ["no external side effects"],
        supporting_documents: [{ id: "223e4567-e89b-42d3-a456-426614174000", problemId: "323e4567-e89b-42d3-a456-426614174000", filename: "runbook.txt", mimeType: "text/plain", sizeBytes: 128, sha256: "f".repeat(64), extractionStatus: "EXTRACTED", extractedSha256: "e".repeat(64) }],
      },
    });
    const verified = await verifyEnterpriseWorkerDispatch(issued.token, {
      issuer: keys.SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER,
      audience: keys.SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE,
      publicKeys: { "test-key": publicPem },
      allowedWorkerProfiles: [keys.SOLVEX_ENTERPRISE_WORKER_PROFILE],
      sandboxPolicySha256: keys.SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256,
      replayStore: { async consume() { return true; } },
    });
    assert.equal(verified.claims.tenant_id, "tenant-test");
    assert.equal(verified.claims.job_id, JOB);
    assert.equal(verified.claims.worker_id, "worker-test");
    assert.equal(verified.claims.worker_profile, keys.SOLVEX_ENTERPRISE_WORKER_PROFILE);
    assert.match(verified.claims.source_sha256, /^[a-f0-9]{64}$/);
    assert.notEqual(issued.claims.source_sha256, changedDocument.claims.source_sha256, "attachment changes must invalidate the signed source binding");
    assert.equal(verified.claims.exp - verified.claims.iat, 120);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("issuer refuses a job outside the exact queued tenant/job binding", () => {
  assert.throws(() => createEnterpriseWorkerDispatchToken({
    tenantId: "tenant-test",
    jobId: JOB,
    workItem: {
      job_id: JOB,
      job_status: "RUNNING",
      title: "Test problem",
      description: "No dispatch",
      industry: "software",
      constraints: [],
    },
  }), /exact queued tenant-scoped job/);
});


test("artifact-build dispatch is separately scoped to an already completed 21/21 Motorola job", async () => {
  const pair = generateKeyPairSync("ed25519");
  const privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const keys = {
    SOLVEX_ENTERPRISE_WORKER_ID: "worker-test",
    SOLVEX_ENTERPRISE_WORKER_PROFILE: \`registry.example/solvex/worker@sha256:\${"a".repeat(64)}\`,
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER: "https://kinetic.example/dispatch",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE: "solvex-enterprise-worker",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID: "test-key",
    SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256: "c".repeat(64),
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY: privatePem,
  } as const;
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(keys)) { previous.set(key, process.env[key]); process.env[key] = value; }
  try {
    const workItem = {
      job_id: JOB, job_status: "REVIEW_REQUIRED",
      title: "Continue Motorola ARM64 Android APK Development and Verification",
      description: "Motorola SOLVEX-native Android terminal for XT2417-1; Android 15 ARM64.",
      industry: "Mobile App Development", constraints: ["Preserve the successful run"],
      expected_outcome: "Installable APK",
      supporting_documents: [],
      stages: Array.from({ length: 21 }, (_, index) => ({ stage_number: index + 1, status: "PASSED" })),
      existingSoftwareArtifact: false,
    };
    const source = serializeEnterpriseSourceArtifact({
      title: workItem.title, description: workItem.description, industry: workItem.industry,
      constraints: workItem.constraints, expected_outcome: workItem.expected_outcome,
      supporting_documents: workItem.supporting_documents,
    });
    const source_sha256 = createHash("sha256").update(source).digest("hex");
    const issued = createEnterpriseArtifactBuildDispatchToken({
      tenantId: "tenant-test", jobId: JOB, workItem: { ...workItem, source_sha256 },
    });
    const verified = await verifyEnterpriseWorkerDispatch(issued.token, {
      issuer: keys.SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER,
      audience: keys.SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE,
      publicKeys: { "test-key": publicPem },
      allowedWorkerProfiles: [keys.SOLVEX_ENTERPRISE_WORKER_PROFILE],
      sandboxPolicySha256: keys.SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256,
      replayStore: { async consume() { return true; } },
    });
    assert.equal(verified.claims.scope, "enterprise:job:artifact-build");
    assert.equal(verified.claims.source_sha256, source_sha256);
    assert.equal(verified.claims.job_id, JOB);
  } finally {
    for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

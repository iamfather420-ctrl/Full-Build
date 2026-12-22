import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { extractSoftwareArtifactWorkerCandidate } from "./software-artifact-result.js";

const bytes = Buffer.from("private software package");
const digest = createHash("sha256").update(bytes).digest("hex");
const manifest = {
  schemaVersion: 1,
  artifactId: "8a3a2b14-3a0e-4b6a-9a7a-0d7f0c8f9a11",
  tenantId: "tenant-a",
  solutionJobId: "b9a8c7d6-e5f4-4a3b-8c2d-1e0f9a8b7c6d",
  kind: "web_app",
  target: "browser",
  format: "zip",
  displayName: "Portal",
  version: "1.0.0",
  sourceSha256: "a".repeat(64),
  buildRecipeSha256: "b".repeat(64),
  artifactSha256: digest,
  sizeBytes: bytes.length,
  contentType: "application/zip",
  createdAt: "2026-12-22T12:00:00.000Z",
};

test("legacy JIT-only worker result remains supported", () => {
  assert.equal(extractSoftwareArtifactWorkerCandidate({ state: "SOLUTION_JOB_SCORED" }), null);
});

test("extracts a digest- and size-bound typed artifact candidate", () => {
  const candidate = extractSoftwareArtifactWorkerCandidate({
    software_artifact_manifest: manifest,
    software_artifact_bytes_base64: bytes.toString("base64"),
  });
  assert.equal(candidate?.manifest.artifactSha256, digest);
  assert.deepEqual(candidate?.bytes, bytes);
});

test("rejects incomplete candidate fields", () => {
  assert.throws(() => extractSoftwareArtifactWorkerCandidate({
    software_artifact_manifest: manifest,
  }), /malformed/);
});

test("rejects bytes that do not match the manifest digest", () => {
  assert.throws(() => extractSoftwareArtifactWorkerCandidate({
    software_artifact_manifest: manifest,
    software_artifact_bytes_base64: Buffer.from("tampered").toString("base64"),
  }), /digest and size/);
});

test("rejects customer-supplied authority fields in the manifest", () => {
  assert.throws(() => extractSoftwareArtifactWorkerCandidate({
    software_artifact_manifest: { ...manifest, executionAuthorized: true },
    software_artifact_bytes_base64: bytes.toString("base64"),
  }), /manifest failed validation/);
});

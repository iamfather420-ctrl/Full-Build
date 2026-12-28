import assert from "node:assert/strict";
import testCase from "node:test";
import {
  softwareArtifactSha256,
  validateSoftwareArtifactManifest,
  verifySoftwareArtifactBytes,
} from "./software-artifact-contract.js";

const bytes = Buffer.from("SOLVEX artifact fixture");
const digest = softwareArtifactSha256(bytes);
const valid = {
  schemaVersion: 1,
  artifactId: "8a3a2b14-3a0e-4b6a-9a7a-0d7f0c8f9a11",
  tenantId: "tenant-test",
  solutionJobId: "b9a8c7d6-e5f4-4a3b-8c2d-1e0f9a8b7c6d",
  kind: "web_app",
  target: "browser",
  format: "zip",
  displayName: "Customer Portal",
  version: "1.0.0",
  sourceSha256: "a".repeat(64),
  buildRecipeSha256: "b".repeat(64),
  artifactSha256: digest,
  sizeBytes: bytes.length,
  contentType: "application/zip",
  entrypoint: "dist/index.html",
  createdAt: "2026-12-22T12:00:00.000Z",
};

testCase("accepts a tenant/job-bound general software artifact manifest", () => {
  const result = validateSoftwareArtifactManifest(valid);
  assert.equal(result.valid, true);
  assert.equal(result.manifest?.kind, "web_app");
});

testCase("supports all declared software artifact families", () => {
  for (const kind of ["web_app","mobile_app","desktop_app","api_service","library","cli_tool","automation","data_pipeline","firmware"]) {
    assert.equal(validateSoftwareArtifactManifest({ ...valid, kind }).valid, true, kind);
  }
});


testCase("requires Motorola Android APK metadata with a verified signature, passing tests and ARM64 compatibility", () => {
  const androidBuild = {
    packageName: "com.uarefake.solvex",
    minSdkVersion: 26,
    targetSdkVersion: 35,
    nativeAbis: ["arm64-v8a"],
    signatureVerified: true,
    unitTestsPassed: true,
    unitTestCount: 3,
    buildVariant: "debug",
    targetDevice: "Motorola XT2417-1 fogo / Android 15 / ARM64",
    sourceRepository: "iamfather420-ctrl/app-builder-workspace",
    sourceCommit: "af0b4df3708747bdd36530210e1f7777ea474de3",
    sourceManifestSha256: "c".repeat(64),
    sourceBundleSha256: "d".repeat(64),
  };
  const android = { ...valid, kind: "mobile_app", target: "android", format: "apk",
    contentType: "application/octet-stream", entrypoint: "com.uarefake.solvex.MainActivity", projectSourceSha256: "d".repeat(64), androidBuild };
  assert.equal(validateSoftwareArtifactManifest(android).valid, true);
  assert.ok(validateSoftwareArtifactManifest({ ...android, androidBuild: undefined }).errors.includes("android_build_metadata_required"));
  assert.ok(validateSoftwareArtifactManifest({ ...android, androidBuild: { ...androidBuild, nativeAbis: ["x86_64"] } }).errors.includes("invalid_androidBuild"));
  assert.ok(validateSoftwareArtifactManifest({ ...android, androidBuild: { ...androidBuild, signatureVerified: false } }).errors.includes("invalid_androidBuild"));
});

testCase("rejects unknown artifact families and targets", () => {
  assert.ok(validateSoftwareArtifactManifest({ ...valid, kind: "unknown" }).errors.includes("unsupported_kind"));
  assert.ok(validateSoftwareArtifactManifest({ ...valid, target: "unknown" }).errors.includes("unsupported_target"));
});

testCase("rejects authority and proof claims embedded in customer manifests", () => {
  const result = validateSoftwareArtifactManifest({ ...valid, executionAuthorized: true, proofReceipt: "forged" });
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("authority_field_not_permitted"));
});

testCase("rejects invalid digests, oversized artifacts, and unsafe entrypoints", () => {
  assert.equal(validateSoftwareArtifactManifest({ ...valid, artifactSha256: "bad" }).valid, false);
  assert.equal(validateSoftwareArtifactManifest({ ...valid, sizeBytes: 41 * 1024 * 1024 }).valid, false);
  assert.equal(validateSoftwareArtifactManifest({ ...valid, entrypoint: "../run.sh" }).valid, false);
});

testCase("verifies the exact artifact bytes against manifest digest and size", () => {
  const parsed = validateSoftwareArtifactManifest(valid);
  assert.ok(parsed.manifest);
  assert.equal(verifySoftwareArtifactBytes(parsed.manifest, bytes).verified, true);
  assert.equal(verifySoftwareArtifactBytes(parsed.manifest, Buffer.from("different")).verified, false);
});

testCase("rejects non-object manifests", () => {
  assert.equal(validateSoftwareArtifactManifest(null).valid, false);
  assert.equal(validateSoftwareArtifactManifest([]).valid, false);
});

testCase("binds optional native toolchain provenance to an immutable image digest", () => {
  const pinned = "sha256:" + "c".repeat(64);
  assert.equal(validateSoftwareArtifactManifest({ ...valid, toolchainImageDigest: pinned }).valid, true);
  assert.equal(validateSoftwareArtifactManifest({ ...valid, toolchainImageDigest: "ghcr.io/solvex/android-builder@sha256:" + "d".repeat(64) }).valid, true);
  const invalid = validateSoftwareArtifactManifest({ ...valid, toolchainImageDigest: "latest" });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.includes("invalid_toolchainImageDigest"));
});

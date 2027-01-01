import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { verifyPlatformArtifactIndependently, INDEPENDENT_VERIFIER_ID, PLATFORM_BUILDER_ID } from "./artifact-independent-verification.js";
import { evaluatePlatformCapabilities, loadPlatformCapabilityEvidence } from "./platform-capability-registry.js";
import { PLATFORM_PRODUCTION_TARGETS, matchPlatformProductionTarget } from "./platform-production-catalog.js";
import { runPlatformProductionLifecycle, type PlatformProductionRequest } from "./platform-production-lifecycle.js";
import { commandExists } from "./platform-packaging.js";
import { getPlatformProductionTarget } from "./platform-production-catalog.js";

const jobId = "123e4567-e89b-42d3-a456-426614174000";
const sourceSha256 = "a".repeat(64);

function request(overrides: Partial<PlatformProductionRequest> = {}): PlatformProductionRequest {
  return {
    tenantId: "tenant-a",
    jobId,
    sourceSha256,
    kind: "cli_tool",
    target: "linux",
    format: "tar_gzip",
    displayName: "SOLVEX CLI",
    version: "1.0.0",
    verification: { status: "VERIFIED", contract: "PROBLEM_SOLUTION_VARIABLES" },
    solution: { solutionId: "SOL-CLI-1", recommendation: "Ship a Linux CLI that prints the verified token." },
    variables: { title: "Linux CLI", description: "Need a runnable command-line artifact." },
    ...overrides,
  };
}

test("catalog covers every Mission 6 platform target", () => {
  const ids = PLATFORM_PRODUCTION_TARGETS.map(item => item.id);
  for (const id of [
    "web_app", "api_service", "library_sdk", "cli_linux", "linux_deb", "linux_rpm",
    "oci_container", "wasm", "jar", "android_apk", "android_aab", "windows_exe",
    "windows_msi", "macos_dmg", "ios_ipa", "firmware", "iso", "img",
  ]) assert.ok(ids.includes(id), id);
  assert.equal(matchPlatformProductionTarget({ kind: "cli_tool", target: "linux", format: "tar_gzip" })?.id, "cli_linux");
});

test("capability stays NOT_DEMONSTRATED without a recorded run ID and checksum", async () => {
  const forged = evaluatePlatformCapabilities([{
    targetId: "cli_linux", status: "DEMONSTRATED", artifactName: "cli.tar.gz",
    artifactSha256: "b".repeat(64),
  }]);
  assert.equal(forged.find(item => item.targetId === "cli_linux")?.status, "NOT_DEMONSTRATED");
  const empty = evaluatePlatformCapabilities([]);
  assert.equal(empty.length, PLATFORM_PRODUCTION_TARGETS.length);
  assert.ok(empty.every(item => item.status === "NOT_DEMONSTRATED"));
});

test("recorded CI evidence can mark a platform DEMONSTRATED only with checksum and run IDs", async () => {
  const raw = JSON.parse(await readFile(new URL("../../docs/evidence/platform-production-capability.json", import.meta.url), "utf8"));
  const records = evaluatePlatformCapabilities(loadPlatformCapabilityEvidence(raw));
  assert.equal(records.length, PLATFORM_PRODUCTION_TARGETS.length);
  for (const record of records) {
    if (record.status === "DEMONSTRATED") {
      assert.match(String(record.artifactSha256), /^[a-f0-9]{64}$/);
      assert.match(String(record.runId), /^[0-9]{5,20}$/);
      assert.match(String(record.testRunId), /^[0-9]{5,20}$/);
      assert.ok(record.artifactName);
    } else {
      assert.equal(record.status, "NOT_DEMONSTRATED");
      assert.ok(record.gap);
    }
  }
});

test("lifecycle may test an unverified candidate in isolation but cannot mark it publishable", async (t) => {
  if (process.platform !== "linux" || !(await commandExists("gcc"))) {
    t.skip("Linux gcc is required for the isolated CLI candidate test");
    return;
  }
  const result = await runPlatformProductionLifecycle(request({
    verification: { status: "NOT_VERIFIED", contract: "PROBLEM_SOLUTION_VARIABLES" },
  }));
  assert.equal(result.status, "COMPLETED");
  if (result.status !== "COMPLETED") return;
  assert.equal(result.verification.verdict, "PASSED");
  assert.equal(result.platformTests.passed, true);
  assert.equal(result.publishable, false);
});

test("lifecycle blocks a candidate whose problem-solution verification has failed", async () => {
  const result = await runPlatformProductionLifecycle(request({
    verification: { status: "FAILED", contract: "PROBLEM_SOLUTION_VARIABLES" },
  }));
  assert.deepEqual(result, {
    status: "BUILD_BLOCKED",
    reason: "PROBLEM_SOLUTION_VARIABLES_VERIFICATION_FAILED",
    publishable: false,
  });
});

test("lifecycle fails closed when solution and variables are missing", async () => {
  const result = await runPlatformProductionLifecycle(request({
    solution: { solutionId: "", recommendation: "" },
  }));
  assert.equal(result.status, "BUILD_BLOCKED");
  if (result.status === "BUILD_BLOCKED") assert.equal(result.reason, "VERIFIED_SOLUTION_REQUIRED");
});

test("linux CLI real build is independently verified and checksum-bound", async (t) => {
  if (process.platform !== "linux" || !(await commandExists("gcc"))) {
    t.skip("Linux gcc is required for the CLI demonstration build");
    return;
  }
  const result = await runPlatformProductionLifecycle(request());
  assert.equal(result.status, "COMPLETED");
  if (result.status !== "COMPLETED") return;
  assert.equal(result.artifactSha256.length, 64);
  assert.equal(result.verification.verifierId, INDEPENDENT_VERIFIER_ID);
  assert.equal(result.verification.builderId, PLATFORM_BUILDER_ID);
  assert.equal(result.verification.independent, true);
  assert.equal(result.verification.verdict, "PASSED");
  assert.equal(result.publishable, true);
  assert.equal(result.verification.runtimeEvidence.stdout?.toString().includes("SOLVEX_OK:SOL-CLI-1"), true);
});

test("independent verification rejects a tampered checksum and keeps the artifact unpublishable", async (t) => {
  if (process.platform !== "linux" || !(await commandExists("gcc"))) {
    t.skip("Linux gcc is required for the CLI demonstration build");
    return;
  }
  const built = await runPlatformProductionLifecycle(request());
  assert.equal(built.status, "COMPLETED");
  if (built.status !== "COMPLETED") return;
  const target = getPlatformProductionTarget("cli_linux");
  assert.ok(target);
  const verdict = await verifyPlatformArtifactIndependently({
    target,
    artifactName: built.artifactName,
    bytes: built.bytes,
    expectedSha256: "f".repeat(64),
    provenance: {
      tenantId: "tenant-a", jobId, sourceSha256, solutionId: "SOL-CLI-1",
      builderId: PLATFORM_BUILDER_ID, recipeSha256: "c".repeat(64), toolchain: { gcc: "gcc" },
    },
    expectedRuntimeToken: "SOLVEX_OK:SOL-CLI-1",
    acceptance: { requireRuntimeToken: true, requireChecksumMatch: true, requireProvenance: true },
  });
  assert.equal(verdict.verdict, "FAILED");
  assert.equal(verdict.publishable, false);
  assert.ok(verdict.findings.some(item => item.id === "CHECKSUM_MISMATCH"));
  assert.equal(verdict.recursiveImprovement?.schema, "SOLVEX_RECURSIVE_IMPROVEMENT_FINDING_V1");
});

test("web, API, JAR, WASM, DEB, ISO, IMG and firmware recipes produce independently verified artifacts", async (t) => {
  if (process.platform !== "linux") {
    t.skip("Linux host required for this recipe batch");
    return;
  }
  const cases: Array<Partial<PlatformProductionRequest> & { need?: string }> = [
    { kind: "web_app", target: "browser", format: "zip" },
    { kind: "api_service", target: "server", format: "zip" },
    { kind: "library", target: "linux", format: "npm_tarball", need: "npm" },
    { kind: "library", target: "linux", format: "jar", need: "javac" },
    { kind: "library", target: "wasm", format: "wasm", need: "wasm-ld" },
    { kind: "desktop_app", target: "linux", format: "deb", need: "dpkg-deb" },
    { kind: "desktop_app", target: "linux", format: "rpm", need: "rpmbuild" },
    { kind: "container_image", target: "container", format: "container_image_digest", need: "gcc" },
    { kind: "firmware", target: "embedded", format: "tar_gzip", need: "arm-none-eabi-gcc" },
    { kind: "operating_system", target: "linux", format: "iso" },
    { kind: "operating_system", target: "linux", format: "img" },
  ];
  for (const item of cases) {
    if (item.need && !(await commandExists(item.need))) continue;
    const result = await runPlatformProductionLifecycle(request({
      kind: item.kind, target: item.target, format: item.format,
      solution: { solutionId: `SOL-${item.format}`, recommendation: "verified" },
    }));
    assert.equal(result.status, "COMPLETED", `${item.kind}/${item.format}: ${result.status === "BUILD_BLOCKED" ? result.reason : ""}`);
    if (result.status !== "COMPLETED") continue;
    assert.equal(result.verification.verdict, "PASSED", `${item.format} ${JSON.stringify(result.verification.findings)} ${JSON.stringify(result.verification.checks)}`);
    assert.equal(result.publishable, true);
  }
});

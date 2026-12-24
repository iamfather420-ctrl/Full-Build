import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { validateSandboxArgv } from "../security/IsolatedExecutionSandbox.js";
import {
  SOFTWARE_PRODUCTION_ADAPTERS,
  buildTypedSoftwareArtifact,
  type TypedSoftwareBuildRequest,
} from "./software-production-adapters.js";

const jobId = "123e4567-e89b-42d3-a456-426614174000";
const sourceSha256 = "a".repeat(64);
const file = { path: "src/main.txt", contentBase64: Buffer.from("source").toString("base64") };
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function request(overrides: Partial<TypedSoftwareBuildRequest> = {}): TypedSoftwareBuildRequest {
  return {
    kind: "mobile_app", target: "android", format: "apk", displayName: "Customer App",
    version: "1.0.0", tenantId: "tenant-a", jobId, sourceSha256, files: [file], ...overrides,
  };
}
function setImage(env: string) {
  const previous = process.env[env];
  process.env[env] = "ghcr.io/solvex/test-builder@sha256:" + "c".repeat(64);
  return () => previous === undefined ? delete process.env[env] : (process.env[env] = previous);
}
function workerOutput(req: TypedSoftwareBuildRequest, bytes = Buffer.from("native-artifact")) {
  return {
    state: "SOFTWARE_ARTIFACT_BUILT", kind: req.kind, target: req.target, format: req.format,
    contentType: req.format === "zip" ? "application/zip" : "application/octet-stream",
    artifactBase64: bytes.toString("base64"), artifactSha256: digest(bytes),
    buildRecipeSha256: "b".repeat(64), sizeBytes: bytes.length,
    toolchainImageDigest: "ghcr.io/solvex/test-builder@sha256:" + "c".repeat(64),
    networkAccess: false, dependencyInstallPerformed: false, customerArtifactExecuted: false,
  };
}

test("five adapter families cover the requested software production roadmap", () => {
  assert.deepEqual(SOFTWARE_PRODUCTION_ADAPTERS.map(adapter => adapter.family),
    ["android", "desktop", "libraries", "services", "systems"]);
  assert.ok(SOFTWARE_PRODUCTION_ADAPTERS.every(adapter => adapter.timeoutMs <= 120_000));
});

test("Android APK build dispatches only to the pinned Android image and binds output", async () => {
  const restore = setImage("SOLVEX_ANDROID_BUILDER_IMAGE");
  try {
    const req = request();
    const bytes = Buffer.from("apk-fixture");
    const result = await buildTypedSoftwareArtifact({
      request: req,
      runSandbox: async (image, argv, input, limits) => {
        assert.match(image, /@sha256:[a-f0-9]{64}$/);
        assert.deepEqual(argv, []);
        const payload = JSON.parse(input);
        assert.equal(payload.family, "android");
        assert.equal(payload.policy.networkAccess, false);
        assert.equal(payload.policy.dependencyInstallAllowed, false);
        assert.equal(limits?.memoryBytes, 2 * 1024 ** 3);
        return { passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false,
          memoryLimitBytes: 1, output: JSON.stringify(workerOutput(req, bytes)) };
      },
    });
    assert.equal(result.status, "BUILT");
    if (result.status === "BUILT") {
      assert.equal(result.manifest.format, "apk");
      assert.equal(result.manifest.tenantId, "tenant-a");
      assert.deepEqual(result.bytes, bytes);
    }
  } finally { restore(); }
});

test("desktop, library, service, and systems requests route to their own toolchain family", async () => {
  const cases: Array<{ env: string; request: TypedSoftwareBuildRequest; family: string }> = [
    { env: "SOLVEX_DESKTOP_BUILDER_IMAGE", family: "desktop", request: request({ kind: "desktop_app", target: "linux", format: "deb" }) },
    { env: "SOLVEX_LIBRARY_BUILDER_IMAGE", family: "libraries", request: request({ kind: "library", target: "wasm", format: "wasm" }) },
    { env: "SOLVEX_SERVICE_BUILDER_IMAGE", family: "services", request: request({ kind: "container_image", target: "container", format: "container_image_digest" }) },
    { env: "SOLVEX_SYSTEMS_BUILDER_IMAGE", family: "systems", request: request({ kind: "firmware", target: "embedded", format: "tar_gzip" }) },
  ];
  for (const item of cases) {
    const restore = setImage(item.env);
    try {
      const result = await buildTypedSoftwareArtifact({
        request: item.request,
        runSandbox: async (_image, _argv, input) => {
          assert.equal(JSON.parse(input).family, item.family);
          return { passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false,
            memoryLimitBytes: 1, output: JSON.stringify(workerOutput(item.request)) };
        },
      });
      assert.equal(result.status, "BUILT", item.family);
      if (result.status === "BUILT") assert.equal(result.family, item.family);
    } finally { restore(); }
  }
});

test("typed adapters fail closed when toolchain images are not pinned", async () => {
  const old = process.env.SOLVEX_ANDROID_BUILDER_IMAGE;
  delete process.env.SOLVEX_ANDROID_BUILDER_IMAGE;
  try {
    const result = await buildTypedSoftwareArtifact({ request: request(),
      runSandbox: async () => { throw new Error("sandbox must not run"); } });
    assert.deepEqual(result, { status: "BUILDER_NOT_CONFIGURED", family: "android",
      requiredImageEnv: "SOLVEX_ANDROID_BUILDER_IMAGE" });
  } finally { if (old !== undefined) process.env.SOLVEX_ANDROID_BUILDER_IMAGE = old; }
});

test("typed adapters reject unsupported combinations and forged worker claims", async () => {
  const restore = setImage("SOLVEX_ANDROID_BUILDER_IMAGE");
  try {
    const unsupported = await buildTypedSoftwareArtifact({ request: request({ target: "ios", format: "ipa" }) });
    assert.deepEqual(unsupported, { status: "BUILD_BLOCKED", reason: "SOFTWARE_KIND_TARGET_FORMAT_NOT_SUPPORTED" });
    const req = request();
    const forged = workerOutput(req) as Record<string, unknown>;
    forged.customerArtifactExecuted = true;
    const rejected = await buildTypedSoftwareArtifact({ request: req,
      runSandbox: async () => ({ passed: true, containerId: "test", exitCode: 0, timedOut: false,
        oomKilled: false, memoryLimitBytes: 1, output: JSON.stringify(forged) }) });
    assert.deepEqual(rejected, { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_OUTPUT_CONTRACT_REJECTED" });
  } finally { restore(); }
});

test("typed adapters reject output bytes that do not match the worker digest", async () => {
  const restore = setImage("SOLVEX_ANDROID_BUILDER_IMAGE");
  try {
    const req = request();
    const output = workerOutput(req);
    output.artifactSha256 = "f".repeat(64);
    const result = await buildTypedSoftwareArtifact({ request: req,
      runSandbox: async () => ({ passed: true, containerId: "test", exitCode: 0, timedOut: false,
        oomKilled: false, memoryLimitBytes: 1, output: JSON.stringify(output) }) });
    assert.deepEqual(result, { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_ARTIFACT_INTEGRITY_FAILED" });
  } finally { restore(); }
});

test("typed adapters reject a worker that reports a different pinned toolchain image", async () => {
  const restore = setImage("SOLVEX_ANDROID_BUILDER_IMAGE");
  try {
    const req = request();
    const output = workerOutput(req) as Record<string, unknown>;
    output.toolchainImageDigest = "ghcr.io/solvex/other-image@sha256:" + "d".repeat(64);
    const result = await buildTypedSoftwareArtifact({ request: req,
      runSandbox: async () => ({ passed: true, containerId: "test", exitCode: 0, timedOut: false,
        oomKilled: false, memoryLimitBytes: 1, output: JSON.stringify(output) }) });
    assert.deepEqual(result, { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_OUTPUT_CONTRACT_REJECTED" });
  } finally { restore(); }
});


test("typed adapter can use the pinned image ENTRYPOINT without an argv override", () => {
  assert.doesNotThrow(() => validateSandboxArgv([]));
  assert.doesNotThrow(() => validateSandboxArgv(["--version"]));
  assert.throws(() => validateSandboxArgv([3 as unknown as string]), /Sandbox argv is invalid/);
});

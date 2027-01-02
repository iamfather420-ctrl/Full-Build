import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import JSZip from "jszip";
import { validateSandboxArgv } from "../security/IsolatedExecutionSandbox.js";
import { SOFTWARE_PRODUCTION_TYPES } from "./software-production-registry.js";
import {
  SOFTWARE_PRODUCTION_ADAPTERS,
  buildTypedSoftwareArtifact,
  type TypedSoftwareBuildRequest,
} from "./software-production-adapters.js";

const jobId = "123e4567-e89b-42d3-a456-426614174000";
const sourceSha256 = "a".repeat(64);
const image = "ghcr.io/solvex/solvex-toolchain-services@sha256:" + "c".repeat(64);
const files = [
  { path: "package.json", contentBase64: Buffer.from(JSON.stringify({ name: "fixture", version: "1.0.0", main: "server.js" })).toString("base64") },
  { path: "server.js", contentBase64: Buffer.from("export const handler = () => ({ statusCode: 200 });").toString("base64") },
];
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function request(overrides: Partial<TypedSoftwareBuildRequest> = {}): TypedSoftwareBuildRequest {
  return {
    kind: "cloud_service", target: "server", format: "zip", displayName: "Customer Service",
    version: "1.0.0", tenantId: "tenant-a", jobId, sourceSha256, files, ...overrides,
  };
}
function setImage() {
  const keys = ["SOLVEX_SERVICE_BUILDER_IMAGE", "DOCKER_HOST", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.SOLVEX_SERVICE_BUILDER_IMAGE = image;
  process.env.DOCKER_HOST = "tcp://isolated-builder.invalid:2376";
  process.env.DOCKER_TLS_VERIFY = "1";
  process.env.DOCKER_CERT_PATH = "/tmp/test-docker-certs";
  return () => keys.forEach(key => previous[key] === undefined ? delete process.env[key] : (process.env[key] = previous[key]));
}
function workerOutput(req: TypedSoftwareBuildRequest, bytes = Buffer.from("PK\\u0003\\u0004service-package")) {
  return {
    state: "SOFTWARE_ARTIFACT_BUILT", family: "services", kind: req.kind, target: req.target, format: req.format,
    contentType: "application/zip", entrypoint: "server.js",
    artifactBase64: bytes.toString("base64"), artifactSha256: digest(bytes),
    buildRecipeSha256: "b".repeat(64), sizeBytes: bytes.length,
    toolchainImageDigest: image,
    networkAccess: false, dependencyInstallPerformed: false, customerArtifactExecuted: false,
  };
}

test("toolchain families are catalogued; Android and iOS mobile_app routing is enabled", () => {
  assert.deepEqual(SOFTWARE_PRODUCTION_ADAPTERS.map(adapter => adapter.family),
    ["android", "ios", "desktop", "libraries", "services", "systems"]);
  const android = SOFTWARE_PRODUCTION_ADAPTERS.find(item => item.family === "android");
  assert.deepEqual(android?.kinds, ["mobile_app"]);
  assert.deepEqual(android?.targets, ["android"]);
  assert.deepEqual(android?.formats, ["apk", "aab"]);
  const ios = SOFTWARE_PRODUCTION_ADAPTERS.find(item => item.family === "ios");
  assert.deepEqual(ios?.kinds, ["mobile_app"]);
  assert.deepEqual(ios?.targets, ["ios"]);
  assert.deepEqual(ios?.formats, ["ipa"]);
  assert.equal(ios?.imageEnv, "SOLVEX_IOS_BUILDER_IMAGE");
  const desktop = SOFTWARE_PRODUCTION_ADAPTERS.find(item => item.family === "desktop");
  assert.deepEqual(desktop?.kinds, ["desktop_app", "cli_tool"]);
  const libraries = SOFTWARE_PRODUCTION_ADAPTERS.find(item => item.family === "libraries");
  assert.deepEqual(libraries?.kinds, ["library"]);
  const systems = SOFTWARE_PRODUCTION_ADAPTERS.find(item => item.family === "systems");
  assert.deepEqual(systems?.kinds, ["firmware", "operating_system"]);
  const services = SOFTWARE_PRODUCTION_ADAPTERS.find(item => item.family === "services");
  assert.deepEqual(services?.kinds, ["cloud_service", "web_app", "api_service", "container_image"]);
  assert.deepEqual(services?.targets, ["server", "browser", "container"]);
  assert.deepEqual(services?.formats, ["zip", "container_image_digest"]);
});


function androidRequest(overrides: Partial<TypedSoftwareBuildRequest> = {}): TypedSoftwareBuildRequest {
  const sourceRepository = "iamfather420-ctrl/app-builder-workspace";
  const sourceCommit = "af0b4df3708747bdd36530210e1f7777ea474de3";
  const targetDevice = "Motorola XT2417-1 fogo / Android 15 / ARM64";
  const manifestBytes = Buffer.from(JSON.stringify({
    schema: "SOLVEX_ANDROID_SOURCE_SNAPSHOT_V1", sourceRepository, sourceCommit,
    packageName: "com.uarefake.solvex", targetDevice,
  }));
  const androidFiles = [
    { path: "solvex-source-manifest.json", contentBase64: manifestBytes.toString("base64") },
    { path: "settings.gradle.kts", contentBase64: Buffer.from('rootProject.name = "SOLVEXMobile"').toString("base64") },
  ];
  const sourceDigest = createHash("sha256");
  for (const file of androidFiles) {
    const bytes = Buffer.from(file.contentBase64, "base64");
    sourceDigest.update(file.path, "utf8");
    sourceDigest.update(Buffer.from([0]));
    sourceDigest.update(bytes);
    sourceDigest.update(Buffer.from([0]));
  }
  return request({
    kind: "mobile_app", target: "android", format: "apk",
    displayName: "SOLVEX Mobile Terminal", targetDevice, files: androidFiles,
    sourceRepository, sourceCommit, sourceManifestSha256: digest(manifestBytes),
    sourceBundleSha256: sourceDigest.digest("hex"),
    ...overrides,
  });
}
function setAndroidImage() {
  const keys = ["SOLVEX_ANDROID_BUILDER_IMAGE", "SOLVEX_ANDROID_DOCKER_HOST", "SOLVEX_ANDROID_DOCKER_TLS_VERIFY", "SOLVEX_ANDROID_DOCKER_CERT_PATH"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.SOLVEX_ANDROID_BUILDER_IMAGE = "sha256:" + "d".repeat(64);
  process.env.SOLVEX_ANDROID_DOCKER_HOST = "tcp://isolated-builder.invalid:2376";
  process.env.SOLVEX_ANDROID_DOCKER_TLS_VERIFY = "1";
  process.env.SOLVEX_ANDROID_DOCKER_CERT_PATH = "/tmp/test-android-builder-certs";
  return () => keys.forEach(key => previous[key] === undefined ? delete process.env[key] : (process.env[key] = previous[key]));
}
function androidWorkerOutput(req: TypedSoftwareBuildRequest, bytes: Buffer) {
  return {
    state: "SOFTWARE_ARTIFACT_BUILT", family: "android", kind: req.kind, target: req.target, format: req.format,
    contentType: "application/octet-stream", entrypoint: "com.uarefake.solvex.MainActivity",
    artifactBase64: bytes.toString("base64"), artifactSha256: digest(bytes),
    buildRecipeSha256: "e".repeat(64), sizeBytes: bytes.length,
    toolchainImageDigest: process.env.SOLVEX_ANDROID_BUILDER_IMAGE,
    sourceRepository: req.sourceRepository,
    sourceCommit: req.sourceCommit,
    sourceManifestSha256: req.sourceManifestSha256,
    sourceBundleSha256: req.sourceBundleSha256,
    unitTestCount: 3,
    androidBuildReceipt: { packageName: "com.uarefake.solvex", minSdkVersion: 26, targetSdkVersion: 35, nativeAbis: ["arm64-v8a"], signatureVerified: true, unitTestsPassed: true, unitTestCount: 3, buildVariant: "debug", targetDevice: "Motorola XT2417-1 fogo / Android 15 / ARM64", sourceRepository: req.sourceRepository, sourceCommit: req.sourceCommit, sourceManifestSha256: req.sourceManifestSha256, sourceBundleSha256: req.sourceBundleSha256 },
    networkAccess: false, dependencyInstallPerformed: false, customerArtifactExecuted: false,
  };
}

test("Android mobile_app selects the pinned Android family with native Gradle resource limits", async () => {
  const restore = setAndroidImage();
  try {
    const req = androidRequest();
    const zip = new JSZip();
    zip.file("AndroidManifest.xml", "binary-manifest-fixture");
    zip.file("classes.dex", "dex-fixture");
    zip.file("resources.arsc", "resources-fixture");
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    const result = await buildTypedSoftwareArtifact({
      request: req,
      runSandbox: async (usedImage, argv, input, limits) => {
        assert.equal(usedImage, process.env.SOLVEX_ANDROID_BUILDER_IMAGE);
        assert.deepEqual(argv, []);
        const payload = JSON.parse(input);
        assert.equal(payload.family, "android");
        assert.equal(payload.kind, "mobile_app");
        assert.equal(payload.target, "android");
        assert.equal(payload.format, "apk");
        assert.equal(payload.sourceRepository, req.sourceRepository);
        assert.equal(payload.sourceCommit, req.sourceCommit);
        assert.equal(payload.sourceManifestSha256, req.sourceManifestSha256);
        assert.equal(payload.sourceBundleSha256, req.sourceBundleSha256);
        assert.equal(payload.policy.networkAccess, false);
        assert.equal(payload.policy.dependencyInstallAllowed, false);
        assert.equal(limits?.timeoutMs, 1_200_000);
        assert.equal(limits?.memoryBytes, 8 * 1024 ** 3);
        assert.equal(limits?.cpuCount, 4);
        assert.equal(limits?.workspaceBytes, 4 * 1024 ** 3);
        assert.equal(limits?.fileSizeBytes, 256 * 1024 ** 2);
        assert.equal(limits?.openFilesLimit, 1024);
        assert.equal(limits?.dockerProfile, "android");
        return { passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false,
          memoryLimitBytes: 1, output: JSON.stringify(androidWorkerOutput(req, bytes)), stdout: JSON.stringify(androidWorkerOutput(req, bytes)), stderr: "" };
      },
    });
    assert.equal(result.status, "BUILT");
    if (result.status === "BUILT") {
      assert.equal(result.family, "android");
      assert.equal(result.manifest.kind, "mobile_app");
      assert.equal(result.manifest.target, "android");
      assert.equal(result.manifest.format, "apk");
      assert.deepEqual(result.bytes, bytes);
    }
  } finally { restore(); }
});

test("Android mobile_app fails closed until a digest-pinned builder image is configured", async () => {
  const key = "SOLVEX_ANDROID_BUILDER_IMAGE";
  const previous = process.env[key];
  delete process.env[key];
  try {
    const result = await buildTypedSoftwareArtifact({ request: androidRequest(),
      runSandbox: async () => { throw new Error("unconfigured Android image must not start"); } });
    assert.deepEqual(result, { status: "BUILDER_NOT_CONFIGURED", family: "android",
      requiredImageEnv: "SOLVEX_ANDROID_BUILDER_IMAGE" });
  } finally { if (previous !== undefined) process.env[key] = previous; }
});

test("dependency-free cloud service source package dispatches to pinned services image", async () => {
  const restore = setImage();
  try {
    const req = request();
    const bytes = Buffer.from("PK\\u0003\\u0004service-package");
    const result = await buildTypedSoftwareArtifact({
      request: req,
      runSandbox: async (usedImage, argv, input, limits) => {
        assert.equal(usedImage, image);
        assert.deepEqual(argv, []);
        const payload = JSON.parse(input);
        assert.equal(payload.schemaVersion, 1);
        assert.equal(payload.family, "services");
        assert.equal(payload.kind, "cloud_service");
        assert.equal(payload.toolchainImageDigest, image);
        assert.equal(payload.policy.networkAccess, false);
        assert.equal(payload.policy.dependencyInstallAllowed, false);
        assert.equal(payload.policy.customerArtifactExecutionAllowed, false);
        assert.equal(limits?.memoryBytes, 2 * 1024 ** 3);
        return { passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false,
          memoryLimitBytes: 1, output: JSON.stringify(workerOutput(req, bytes)), stdout: JSON.stringify(workerOutput(req, bytes)), stderr: "" };
      },
    });
    assert.equal(result.status, "BUILT");
    if (result.status === "BUILT") {
      assert.equal(result.family, "services");
      assert.equal(result.manifest.format, "zip");
      assert.equal(result.manifest.tenantId, "tenant-a");
      assert.equal(result.manifest.toolchainImageDigest, image);
      assert.deepEqual(result.bytes, bytes);
    }
  } finally { restore(); }
});

test("desktop, library, firmware and container routes fail closed until their digest-pinned images are configured", async () => {
  const restore = setImage();
  try {
    const cases = [
      { req: request({ kind: "desktop_app", target: "linux", format: "deb" }), family: "desktop", env: "SOLVEX_DESKTOP_BUILDER_IMAGE" },
      { req: request({ kind: "library", target: "wasm", format: "wasm" }), family: "libraries", env: "SOLVEX_LIBRARY_BUILDER_IMAGE" },
      { req: request({ kind: "firmware", target: "embedded", format: "tar_gzip" }), family: "systems", env: "SOLVEX_SYSTEMS_BUILDER_IMAGE" },
      { req: request({ kind: "container_image", target: "container", format: "container_image_digest" }), family: "services", env: "SOLVEX_SERVICE_BUILDER_IMAGE" },
    ] as const;
    for (const item of cases) {
      const previous = process.env[item.env];
      delete process.env[item.env];
      try {
        const result = await buildTypedSoftwareArtifact({ request: item.req,
          runSandbox: async () => { throw new Error("unconfigured family must not start a sandbox"); } });
        assert.deepEqual(result, { status: "BUILDER_NOT_CONFIGURED", family: item.family, requiredImageEnv: item.env });
      } finally {
        if (previous !== undefined) process.env[item.env] = previous;
      }
    }
  } finally { restore(); }
});

test("typed service adapter fails closed when its image is not digest pinned", async () => {
  const old = process.env.SOLVEX_SERVICE_BUILDER_IMAGE;
  delete process.env.SOLVEX_SERVICE_BUILDER_IMAGE;
  try {
    const result = await buildTypedSoftwareArtifact({ request: request(),
      runSandbox: async () => { throw new Error("sandbox must not run"); } });
    assert.deepEqual(result, { status: "BUILDER_NOT_CONFIGURED", family: "services",
      requiredImageEnv: "SOLVEX_SERVICE_BUILDER_IMAGE" });
  } finally { if (old !== undefined) process.env.SOLVEX_SERVICE_BUILDER_IMAGE = old; }
});

test("typed adapter rejects forged worker claims", async () => {
  const restore = setImage();
  try {
    const forged = workerOutput(request());
    forged.customerArtifactExecuted = true;
    const rejected = await buildTypedSoftwareArtifact({ request: request(),
      runSandbox: async () => ({ passed: true, containerId: "test", exitCode: 0, timedOut: false,
        oomKilled: false, memoryLimitBytes: 1, output: JSON.stringify(forged), stdout: JSON.stringify(forged), stderr: "" }) });
    assert.deepEqual(rejected, { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_OUTPUT_CONTRACT_REJECTED" });
  } finally { restore(); }
});

test("typed adapter rejects output bytes that do not match the worker digest", async () => {
  const restore = setImage();
  try {
    const output = workerOutput(request());
    output.artifactSha256 = "f".repeat(64);
    const result = await buildTypedSoftwareArtifact({ request: request(),
      runSandbox: async () => ({ passed: true, containerId: "test", exitCode: 0, timedOut: false,
        oomKilled: false, memoryLimitBytes: 1, output: JSON.stringify(output), stdout: JSON.stringify(output), stderr: "" }) });
    assert.deepEqual(result, { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_ARTIFACT_INTEGRITY_FAILED" });
  } finally { restore(); }
});

test("typed adapter rejects a worker that reports a different pinned image", async () => {
  const restore = setImage();
  try {
    const output = workerOutput(request());
    output.toolchainImageDigest = "ghcr.io/solvex/other-image@sha256:" + "d".repeat(64);
    const result = await buildTypedSoftwareArtifact({ request: request(),
      runSandbox: async () => ({ passed: true, containerId: "test", exitCode: 0, timedOut: false,
        oomKilled: false, memoryLimitBytes: 1, output: JSON.stringify(output), stdout: JSON.stringify(output), stderr: "" }) });
    assert.deepEqual(result, { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_OUTPUT_CONTRACT_REJECTED" });
  } finally { restore(); }
});

test("sandbox accepts entrypoint-only argv while retaining type and length validation", () => {
  assert.doesNotThrow(() => validateSandboxArgv([]));
  assert.doesNotThrow(() => validateSandboxArgv(["--version"]));
  assert.throws(() => validateSandboxArgv([3 as unknown as string]), /Sandbox argv is invalid/);
});


test("iOS IPA routes to the ios family and fails closed until a digest-pinned macOS/Xcode image is configured", async () => {
  const key = "SOLVEX_IOS_BUILDER_IMAGE";
  const previous = process.env[key];
  delete process.env[key];
  try {
    const result = await buildTypedSoftwareArtifact({
      request: request({ kind: "mobile_app", target: "ios", format: "ipa", files: [
        { path: "Package.swift", contentBase64: Buffer.from("// ios fixture").toString("base64") },
      ]}),
      runSandbox: async () => { throw new Error("unconfigured iOS image must not start"); },
    });
    assert.deepEqual(result, {
      status: "BUILDER_NOT_CONFIGURED",
      family: "ios",
      requiredImageEnv: "SOLVEX_IOS_BUILDER_IMAGE",
    });
  } finally {
    if (previous !== undefined) process.env[key] = previous;
  }
});

function setIosImage() {
  const keys = ["SOLVEX_IOS_BUILDER_IMAGE", "SOLVEX_IOS_DOCKER_HOST", "SOLVEX_IOS_DOCKER_TLS_VERIFY", "SOLVEX_IOS_DOCKER_CERT_PATH"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.SOLVEX_IOS_BUILDER_IMAGE = "sha256:" + "a".repeat(64);
  process.env.SOLVEX_IOS_DOCKER_HOST = "tcp://macos-xcode-builder.invalid:2376";
  process.env.SOLVEX_IOS_DOCKER_TLS_VERIFY = "1";
  process.env.SOLVEX_IOS_DOCKER_CERT_PATH = "/tmp/test-ios-builder-certs";
  return () => keys.forEach(key => previous[key] === undefined ? delete process.env[key] : (process.env[key] = previous[key]));
}

function iosWorkerOutput(req: TypedSoftwareBuildRequest, bytes: Buffer) {
  return {
    state: "SOFTWARE_ARTIFACT_BUILT", family: "ios", kind: req.kind, target: req.target, format: req.format,
    contentType: "application/octet-stream", entrypoint: "Payload/App.app",
    artifactBase64: bytes.toString("base64"), artifactSha256: digest(bytes),
    buildRecipeSha256: "b".repeat(64), sizeBytes: bytes.length,
    toolchainImageDigest: process.env.SOLVEX_IOS_BUILDER_IMAGE,
    iosBuildReceipt: {
      bundleId: "com.uarefake.solvex",
      deploymentTarget: "17.0",
      buildConfiguration: "Debug",
      signingStyle: "development",
      simulatorInstallVerified: true,
      physicalDeviceVerified: false,
      xcodeVersion: "16.0",
    },
    networkAccess: false, dependencyInstallPerformed: false, customerArtifactExecuted: false,
  };
}

test("iOS IPA accepts a valid Payload/*.app archive and keeps physicalDeviceVerified false", async () => {
  const restore = setIosImage();
  try {
    const req = request({
      kind: "mobile_app", target: "ios", format: "ipa",
      files: [{ path: "Sources/App/App.swift", contentBase64: Buffer.from("import SwiftUI").toString("base64") }],
    });
    const zip = new JSZip();
    zip.file("Payload/App.app/Info.plist", "plist-fixture");
    zip.file("Payload/App.app/App", "binary-fixture");
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    const result = await buildTypedSoftwareArtifact({
      request: req,
      runSandbox: async (usedImage, argv, input, limits) => {
        assert.equal(usedImage, process.env.SOLVEX_IOS_BUILDER_IMAGE);
        const payload = JSON.parse(input);
        assert.equal(payload.family, "ios");
        assert.equal(payload.target, "ios");
        assert.equal(payload.format, "ipa");
        assert.equal(limits?.dockerProfile, "ios");
        return {
          passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false,
          memoryLimitBytes: 1, output: JSON.stringify(iosWorkerOutput(req, bytes)), stdout: JSON.stringify(iosWorkerOutput(req, bytes)), stderr: "",
        };
      },
    });
    assert.equal(result.status, "BUILT");
    if (result.status === "BUILT") {
      assert.equal(result.family, "ios");
      assert.equal(result.manifest.iosBuild?.physicalDeviceVerified, false);
      assert.equal(result.manifest.iosBuild?.simulatorInstallVerified, true);
    }
  } finally { restore(); }
});

test("iOS IPA rejects a worker that claims physical-device verification without evidence", async () => {
  const restore = setIosImage();
  try {
    const req = request({
      kind: "mobile_app", target: "ios", format: "ipa",
      files: [{ path: "Sources/App/App.swift", contentBase64: Buffer.from("import SwiftUI").toString("base64") }],
    });
    const zip = new JSZip();
    zip.file("Payload/App.app/Info.plist", "plist-fixture");
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    const forged = iosWorkerOutput(req, bytes) as any;
    forged.iosBuildReceipt.physicalDeviceVerified = true;
    const result = await buildTypedSoftwareArtifact({
      request: req,
      runSandbox: async () => ({
        passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false,
        memoryLimitBytes: 1, output: JSON.stringify(forged), stdout: JSON.stringify(forged), stderr: "",
      }),
    });
    assert.deepEqual(result, { status: "BUILD_BLOCKED", reason: "IOS_BUILD_RECEIPT_REJECTED" });
  } finally { restore(); }
});

test("iOS never routes through the Android family", async () => {
  const restore = setAndroidImage();
  try {
    const result = await buildTypedSoftwareArtifact({
      request: request({ kind: "mobile_app", target: "ios", format: "ipa", files: [
        { path: "App.swift", contentBase64: Buffer.from("import SwiftUI").toString("base64") },
      ]}),
      runSandbox: async () => { throw new Error("must not use Android sandbox for iOS"); },
    });
    assert.equal(result.status, "BUILDER_NOT_CONFIGURED");
    if (result.status === "BUILDER_NOT_CONFIGURED") {
      assert.equal(result.family, "ios");
      assert.equal(result.requiredImageEnv, "SOLVEX_IOS_BUILDER_IMAGE");
    }
  } finally { restore(); }
});


test("production registry does not advertise contract vocabulary as a wired builder", () => {
  const status = (kind: string) => SOFTWARE_PRODUCTION_TYPES.find(item => item.kind === kind)?.status;
  assert.equal(status("web_app"), "adapter_ready");
  assert.equal(status("api_service"), "adapter_ready");
  assert.equal(status("cloud_service"), "adapter_ready");
  assert.equal(status("mobile_app"), "product_specific_only");
  for (const kind of ["desktop_app", "library", "cli_tool", "firmware", "operating_system", "container_image"]) {
    assert.equal(status(kind), "adapter_ready", kind);
  }
  for (const kind of [
    "automation", "data_pipeline", "system_component", "device_driver", "middleware",
    "compiler", "programming_tool",
  ]) assert.equal(status(kind), "contract_only", kind);
});

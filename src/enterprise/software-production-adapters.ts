import { randomUUID, createHash } from "node:crypto";
import JSZip from "jszip";
import { IsolatedExecutionSandbox } from "../security/IsolatedExecutionSandbox.js";
import {
  SOFTWARE_ARTIFACT_FORMATS,
  SOFTWARE_ARTIFACT_TARGETS,
  validateSoftwareArtifactManifest,
  type SoftwareArtifactFormat,
  type SoftwareArtifactKind,
  type SoftwareArtifactManifest,
  type SoftwareArtifactTarget,
} from "./software-artifact-contract.js";
import { SOFTWARE_PRODUCTION_TYPES } from "./software-production-registry.js";

const MAX_FILES = 1000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const MAX_ARTIFACT_BYTES = 40 * 1024 * 1024;

export type SoftwareAdapterFamily =
  | "android"
  | "ios"
  | "desktop"
  | "libraries"
  | "services"
  | "systems";

export interface SoftwareAdapterDefinition {
  family: SoftwareAdapterFamily;
  imageEnv: string;
  kinds: readonly SoftwareArtifactKind[];
  targets: readonly SoftwareArtifactTarget[];
  formats: readonly SoftwareArtifactFormat[];
  timeoutMs: number;
  memoryBytes: number;
  cpuCount: number;
  pidsLimit: number;
}

export const SOFTWARE_PRODUCTION_ADAPTERS: readonly SoftwareAdapterDefinition[] = [
  {
    family: "android",
    imageEnv: "SOLVEX_ANDROID_BUILDER_IMAGE",
    kinds: ["mobile_app"],
    targets: ["android"],
    formats: ["apk", "aab"],
    timeoutMs: 1_200_000, memoryBytes: 8 * 1024 ** 3, cpuCount: 4, pidsLimit: 256,
  },
  {
    family: "ios",
    imageEnv: "SOLVEX_IOS_BUILDER_IMAGE",
    kinds: ["mobile_app"],
    targets: ["ios"],
    formats: ["ipa"],
    timeoutMs: 1_800_000, memoryBytes: 8 * 1024 ** 3, cpuCount: 4, pidsLimit: 256,
  },
  {
    family: "desktop",
    imageEnv: "SOLVEX_DESKTOP_BUILDER_IMAGE",
    kinds: ["desktop_app", "cli_tool"],
    targets: ["windows", "macos", "linux", "wasm"],
    formats: ["exe", "msi", "dmg", "deb", "rpm", "tar_gzip", "wasm", "zip"],
    timeoutMs: 120_000, memoryBytes: 2 * 1024 ** 3, cpuCount: 2, pidsLimit: 128,
  },
  {
    family: "libraries",
    imageEnv: "SOLVEX_LIBRARY_BUILDER_IMAGE",
    kinds: ["library"],
    targets: ["windows", "macos", "linux", "wasm"],
    formats: ["wheel", "npm_tarball", "jar", "wasm", "exe", "deb", "rpm", "tar_gzip"],
    timeoutMs: 120_000, memoryBytes: 2 * 1024 ** 3, cpuCount: 2, pidsLimit: 128,
  },
  {
    family: "services",
    imageEnv: "SOLVEX_SERVICE_BUILDER_IMAGE",
    kinds: ["cloud_service", "web_app", "api_service", "container_image"],
    targets: ["server", "browser", "container"],
    formats: ["zip", "container_image_digest"],
    timeoutMs: 120_000, memoryBytes: 2 * 1024 ** 3, cpuCount: 2, pidsLimit: 128,
  },
  {
    family: "systems",
    imageEnv: "SOLVEX_SYSTEMS_BUILDER_IMAGE",
    kinds: ["firmware", "operating_system"],
    targets: ["embedded", "linux", "windows", "macos"],
    formats: ["tar_gzip", "iso", "img", "exe", "msi", "deb", "rpm"],
    timeoutMs: 120_000, memoryBytes: 2 * 1024 ** 3, cpuCount: 2, pidsLimit: 128,
  },
] as const;

export interface TypedSoftwareBuildRequest {
  kind: SoftwareArtifactKind;
  target: SoftwareArtifactTarget;
  format: SoftwareArtifactFormat;
  displayName: string;
  version: string;
  tenantId: string;
  jobId: string;
  sourceSha256: string;
  files: Array<{ path: string; contentBase64: string }>;
  targetDevice?: string;
  sourceRepository?: string;
  sourceCommit?: string;
  sourceManifestSha256?: string;
  sourceBundleSha256?: string;
}

export type TypedSoftwareBuildResult =
  | { status: "BUILDER_NOT_CONFIGURED"; family: SoftwareAdapterFamily; requiredImageEnv: string }
  | { status: "BUILD_BLOCKED"; reason: string }
  | { status: "BUILT"; family: SoftwareAdapterFamily; manifest: SoftwareArtifactManifest; bytes: Buffer };

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function validProjectPath(path: string): boolean {
  return path.length > 0 && path.length <= 240 && !path.startsWith("/") && !path.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== ".." && !part.startsWith(".")) &&
    !/(^|\/)(node_modules|\.git|dist|build)(\/|$)/i.test(path);
}

function findAdapter(request: TypedSoftwareBuildRequest): SoftwareAdapterDefinition | undefined {
  const type = SOFTWARE_PRODUCTION_TYPES.find(item => item.kind === request.kind);
  if (!type || !type.targets.includes(request.target) || !type.formats.includes(request.format)) return undefined;
  return SOFTWARE_PRODUCTION_ADAPTERS.find(adapter =>
    adapter.kinds.includes(request.kind) &&
    adapter.targets.includes(request.target) &&
    adapter.formats.includes(request.format),
  );
}

function contentTypeFor(format: SoftwareArtifactFormat): SoftwareArtifactManifest["contentType"] {
  return format === "zip" ? "application/zip" : "application/octet-stream";
}

/**
 * Runs a family-specific, digest-pinned toolchain image in the shared Docker
 * sandbox. Toolchain images must be prebuilt: this job has no network, cannot
 * install dependencies, and cannot execute the resulting customer artifact.
 *
 * Worker stdout JSON contract:
 * SOFTWARE_ARTIFACT_BUILT, exact kind/target/format, contentType,
 * artifactBase64, artifactSha256, buildRecipeSha256, sizeBytes,
 * networkAccess:false, dependencyInstallPerformed:false,
 * customerArtifactExecuted:false, toolchainImageDigest (sha256).
 */
export async function buildTypedSoftwareArtifact(input: {
  request: TypedSoftwareBuildRequest;
  runSandbox?: typeof IsolatedExecutionSandbox.execute;
}): Promise<TypedSoftwareBuildResult> {
  const request = input.request;
  const adapter = findAdapter(request);
  if (!adapter) return { status: "BUILD_BLOCKED", reason: "SOFTWARE_KIND_TARGET_FORMAT_NOT_SUPPORTED" };
  if (adapter.family === "android" && request.targetDevice !== "Motorola XT2417-1 fogo / Android 15 / ARM64") {
    return { status: "BUILD_BLOCKED", reason: "ANDROID_DEVICE_TARGET_REQUIRED" };
  }
  if (!request.tenantId.trim() || request.tenantId.length > 128 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.jobId) ||
      !/^[a-f0-9]{64}$/.test(request.sourceSha256) ||
      !/^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,119}$/.test(request.displayName) ||
      !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(request.version) ||
      !Array.isArray(request.files) || request.files.length < 1 || request.files.length > MAX_FILES) {
    return { status: "BUILD_BLOCKED", reason: "TYPED_BUILD_REQUEST_INVALID" };
  }
  if (!(SOFTWARE_ARTIFACT_TARGETS as readonly string[]).includes(request.target) ||
      !(SOFTWARE_ARTIFACT_FORMATS as readonly string[]).includes(request.format)) {
    return { status: "BUILD_BLOCKED", reason: "TYPED_BUILD_TARGET_OR_FORMAT_UNKNOWN" };
  }
  const files: TypedSoftwareBuildRequest["files"] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const file of request.files) {
    if (!file || typeof file.path !== "string" || !validProjectPath(file.path) ||
        typeof file.contentBase64 !== "string" ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.contentBase64)) {
      return { status: "BUILD_BLOCKED", reason: "TYPED_BUILD_SOURCE_FILE_INVALID" };
    }
    const bytes = Buffer.from(file.contentBase64, "base64");
    if (bytes.toString("base64") !== file.contentBase64 || bytes.length > MAX_FILE_BYTES || seen.has(file.path)) {
      return { status: "BUILD_BLOCKED", reason: "TYPED_BUILD_SOURCE_FILE_INVALID" };
    }
    total += bytes.length;
    if (total > MAX_SOURCE_BYTES) return { status: "BUILD_BLOCKED", reason: "TYPED_BUILD_SOURCE_EXCEEDS_LIMIT" };
    seen.add(file.path);
    files.push({ path: file.path, contentBase64: file.contentBase64 });
  }
  if (adapter.family === "android") {
    if (request.sourceRepository !== "iamfather420-ctrl/app-builder-workspace" ||
        request.sourceCommit !== "af0b4df3708747bdd36530210e1f7777ea474de3" ||
        !/^[a-f0-9]{64}$/.test(String(request.sourceManifestSha256)) ||
        !/^[a-f0-9]{64}$/.test(String(request.sourceBundleSha256))) {
      return { status: "BUILD_BLOCKED", reason: "ANDROID_SOURCE_PROVENANCE_MISSING" };
    }
    const manifestFile = files.find(file => file.path === "solvex-source-manifest.json");
    if (!manifestFile) return { status: "BUILD_BLOCKED", reason: "ANDROID_SOURCE_MANIFEST_MISSING" };
    const manifestBytes = Buffer.from(manifestFile.contentBase64, "base64");
    let sourceManifest: Record<string, unknown>;
    try { sourceManifest = JSON.parse(manifestBytes.toString("utf8")); }
    catch { return { status: "BUILD_BLOCKED", reason: "ANDROID_SOURCE_MANIFEST_INVALID" }; }
    const sourceDigest = createHash("sha256");
    for (const file of files) {
      const bytes = Buffer.from(file.contentBase64, "base64");
      sourceDigest.update(file.path, "utf8");
      sourceDigest.update(Buffer.from([0]));
      sourceDigest.update(bytes);
      sourceDigest.update(Buffer.from([0]));
    }
    if (sourceManifest.schema !== "SOLVEX_ANDROID_SOURCE_SNAPSHOT_V1" ||
        sourceManifest.sourceRepository !== request.sourceRepository ||
        sourceManifest.sourceCommit !== request.sourceCommit ||
        sourceManifest.packageName !== "com.uarefake.solvex" ||
        sourceManifest.targetDevice !== request.targetDevice ||
        sha256(manifestBytes) !== request.sourceManifestSha256 ||
        sourceDigest.digest("hex") !== request.sourceBundleSha256) {
      return { status: "BUILD_BLOCKED", reason: "ANDROID_SOURCE_PROVENANCE_MISMATCH" };
    }
  }

  const image = process.env[adapter.imageEnv]?.trim() ?? "";
  const isAndroidBuild = adapter.family === "android";
  const isIosBuild = adapter.family === "ios";
  const dockerHost = (
    isAndroidBuild ? process.env.SOLVEX_ANDROID_DOCKER_HOST :
    isIosBuild ? process.env.SOLVEX_IOS_DOCKER_HOST :
    process.env.DOCKER_HOST
  )?.trim() ?? "";
  const dockerTlsVerify = isAndroidBuild ? process.env.SOLVEX_ANDROID_DOCKER_TLS_VERIFY
    : isIosBuild ? process.env.SOLVEX_IOS_DOCKER_TLS_VERIFY
    : process.env.DOCKER_TLS_VERIFY;
  const dockerCertPath = (
    isAndroidBuild ? process.env.SOLVEX_ANDROID_DOCKER_CERT_PATH :
    isIosBuild ? process.env.SOLVEX_IOS_DOCKER_CERT_PATH :
    process.env.DOCKER_CERT_PATH
  )?.trim() ?? "";
  if (!(/^sha256:[a-f0-9]{64}$/i.test(image) || /@sha256:[a-f0-9]{64}$/i.test(image)) || !dockerHost.startsWith("tcp://") ||
      dockerTlsVerify !== "1" || !dockerCertPath) {
    return { status: "BUILDER_NOT_CONFIGURED", family: adapter.family, requiredImageEnv: adapter.imageEnv };
  }
  const payload = JSON.stringify({
    schemaVersion: 1, family: adapter.family, kind: request.kind, target: request.target,
    format: request.format, toolchainImageDigest: image,
    ...(request.targetDevice ? { targetDevice: request.targetDevice } : {}),
    ...(request.sourceRepository ? { sourceRepository: request.sourceRepository } : {}),
    ...(request.sourceCommit ? { sourceCommit: request.sourceCommit } : {}),
    ...(request.sourceManifestSha256 ? { sourceManifestSha256: request.sourceManifestSha256 } : {}),
    ...(request.sourceBundleSha256 ? { sourceBundleSha256: request.sourceBundleSha256 } : {}),
    files,
    policy: {
      networkAccess: false, dependencyInstallAllowed: false,
      customerArtifactExecutionAllowed: false, outputMaxBytes: MAX_ARTIFACT_BYTES,
    },
  });
  if (Buffer.byteLength(payload, "utf8") > MAX_SOURCE_BYTES + 1024 * 1024) {
    return { status: "BUILD_BLOCKED", reason: "TYPED_BUILD_INPUT_EXCEEDS_LIMIT" };
  }
  const runSandbox = input.runSandbox ?? IsolatedExecutionSandbox.execute;
  const result = await runSandbox(image, [], payload, {
    timeoutMs: adapter.timeoutMs, memoryBytes: adapter.memoryBytes,
    cpuCount: adapter.cpuCount, pidsLimit: adapter.pidsLimit,
    maxOutputBytes: (adapter.family === "android" || adapter.family === "ios") ? 64 * 1024 * 1024 : 32 * 1024 * 1024,
    ...(adapter.family === "android" ? { workspaceBytes: 4 * 1024 ** 3, fileSizeBytes: 256 * 1024 ** 2, openFilesLimit: 1024, dockerProfile: "android" as const } : {}),
    ...(adapter.family === "ios" ? { workspaceBytes: 4 * 1024 ** 3, fileSizeBytes: 256 * 1024 ** 2, openFilesLimit: 1024, dockerProfile: "ios" as const } : {}),
  });
  if (!result.passed) return { status: "BUILD_BLOCKED", reason: result.error ?? "TYPED_BUILDER_FAILED" };
  let output: unknown;
  try { output = JSON.parse(result.output); }
  catch { return { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_OUTPUT_INVALID_JSON" }; }
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_OUTPUT_INVALID" };
  }
  const value = output as Record<string, unknown>;
  if (value.state === "SOFTWARE_ARTIFACT_BUILD_BLOCKED" && typeof value.reason === "string" &&
      /^[A-Z0-9_]{1,96}$/.test(value.reason)) {
    return { status: "BUILD_BLOCKED", reason: value.reason };
  }
  if (adapter.family === "android" &&
      (value.entrypoint !== "com.uarefake.solvex.MainActivity" ||
       value.sourceRepository !== request.sourceRepository ||
       value.sourceCommit !== request.sourceCommit ||
       value.sourceManifestSha256 !== request.sourceManifestSha256 ||
       value.sourceBundleSha256 !== request.sourceBundleSha256 ||
       !Number.isInteger(value.unitTestCount) || value.unitTestCount !== (value.androidBuildReceipt as Record<string, unknown> | undefined)?.unitTestCount)) {
    return { status: "BUILD_BLOCKED", reason: "ANDROID_BUILD_SOURCE_RECEIPT_MISMATCH" };
  }
  const encoded = value.artifactBase64;
  if (value.state !== "SOFTWARE_ARTIFACT_BUILT" || value.kind !== request.kind ||
      value.target !== request.target || value.format !== request.format ||
      value.contentType !== contentTypeFor(request.format) ||
      value.networkAccess !== false || value.dependencyInstallPerformed !== false ||
      value.customerArtifactExecuted !== false ||
      typeof value.toolchainImageDigest !== "string" ||
      !(/^sha256:[a-f0-9]{64}$/i.test(value.toolchainImageDigest) || /@sha256:[a-f0-9]{64}$/i.test(value.toolchainImageDigest)) || value.toolchainImageDigest !== image ||
      !/^[a-f0-9]{64}$/.test(String(value.artifactSha256)) ||
      !/^[a-f0-9]{64}$/.test(String(value.buildRecipeSha256)) ||
      typeof encoded !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    return { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_OUTPUT_CONTRACT_REJECTED" };
  }
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length < 1 || bytes.length > MAX_ARTIFACT_BYTES ||
      bytes.toString("base64") !== encoded || sha256(bytes) !== value.artifactSha256 ||
      value.sizeBytes !== bytes.length) {
    return { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_ARTIFACT_INTEGRITY_FAILED" };
  }
  let androidBuild: SoftwareArtifactManifest["androidBuild"];
  if (adapter.family === "android") {
    if (request.format !== "apk" || bytes.length < 8 ||
        bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      return { status: "BUILD_BLOCKED", reason: "ANDROID_APK_ARCHIVE_INVALID" };
    }
    let zip: JSZip;
    try { zip = await JSZip.loadAsync(bytes, { checkCRC32: true }); }
    catch { return { status: "BUILD_BLOCKED", reason: "ANDROID_APK_ARCHIVE_INVALID" }; }
    for (const required of ["AndroidManifest.xml", "classes.dex", "resources.arsc"]) {
      if (!zip.file(required)) return { status: "BUILD_BLOCKED", reason: "ANDROID_APK_REQUIRED_ENTRY_MISSING" };
    }
    const receipt = value.androidBuildReceipt;
    const expectedPackage = "com.uarefake.solvex";
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
      return { status: "BUILD_BLOCKED", reason: "ANDROID_BUILD_RECEIPT_MISSING" };
    }
    const metadata = receipt as Record<string, unknown>;
    if (metadata.packageName !== expectedPackage ||
        metadata.minSdkVersion !== 26 || metadata.targetSdkVersion !== 35 ||
        !Array.isArray(metadata.nativeAbis) || !metadata.nativeAbis.includes("arm64-v8a") ||
        metadata.signatureVerified !== true || metadata.unitTestsPassed !== true ||
        !Number.isInteger(metadata.unitTestCount) || Number(metadata.unitTestCount) < 1 ||
        metadata.buildVariant !== "debug" ||
        metadata.sourceRepository !== request.sourceRepository ||
        metadata.sourceCommit !== request.sourceCommit ||
        metadata.sourceManifestSha256 !== request.sourceManifestSha256 ||
        metadata.sourceBundleSha256 !== request.sourceBundleSha256 ||
        !/^[a-f0-9]{64}$/.test(String(metadata.sourceManifestSha256)) ||
        !/^[a-f0-9]{64}$/.test(String(metadata.sourceBundleSha256)) ||
        (request.targetDevice && metadata.targetDevice !== request.targetDevice)) {
      return { status: "BUILD_BLOCKED", reason: "ANDROID_BUILD_RECEIPT_REJECTED" };
    }
    androidBuild = {
      packageName: expectedPackage,
      minSdkVersion: Number(metadata.minSdkVersion),
      targetSdkVersion: Number(metadata.targetSdkVersion),
      nativeAbis: metadata.nativeAbis as string[],
      signatureVerified: true,
      unitTestsPassed: true,
      unitTestCount: Number(metadata.unitTestCount),
      buildVariant: "debug",
      targetDevice: String(metadata.targetDevice),
      sourceRepository: String(metadata.sourceRepository),
      sourceCommit: String(metadata.sourceCommit),
      sourceManifestSha256: String(metadata.sourceManifestSha256),
      sourceBundleSha256: String(metadata.sourceBundleSha256),
    };
  }

  let iosBuild: SoftwareArtifactManifest["iosBuild"];
  if (adapter.family === "ios") {
    if (request.format !== "ipa" || bytes.length < 8 ||
        bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      return { status: "BUILD_BLOCKED", reason: "IOS_IPA_ARCHIVE_INVALID" };
    }
    let zip: JSZip;
    try { zip = await JSZip.loadAsync(bytes, { checkCRC32: true }); }
    catch { return { status: "BUILD_BLOCKED", reason: "IOS_IPA_ARCHIVE_INVALID" }; }
    const hasPayloadApp = Object.keys(zip.files).some(name => /^Payload\/[^/]+\.app\//.test(name));
    if (!hasPayloadApp) {
      return { status: "BUILD_BLOCKED", reason: "IOS_IPA_PAYLOAD_APP_MISSING" };
    }
    const receipt = value.iosBuildReceipt;
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
      return { status: "BUILD_BLOCKED", reason: "IOS_BUILD_RECEIPT_MISSING" };
    }
    const metadata = receipt as Record<string, unknown>;
    if (typeof metadata.bundleId !== "string" ||
        !/^[a-zA-Z][A-Za-z0-9-]*(?:\.[a-zA-Z][A-Za-z0-9-]*)+$/.test(metadata.bundleId) ||
        typeof metadata.deploymentTarget !== "string" ||
        !["Debug", "Release"].includes(String(metadata.buildConfiguration)) ||
        !["automatic", "manual", "ad_hoc", "development"].includes(String(metadata.signingStyle)) ||
        typeof metadata.simulatorInstallVerified !== "boolean" ||
        metadata.physicalDeviceVerified !== false ||
        typeof metadata.xcodeVersion !== "string" ||
        metadata.xcodeVersion.length < 1 || metadata.xcodeVersion.length > 32) {
      return { status: "BUILD_BLOCKED", reason: "IOS_BUILD_RECEIPT_REJECTED" };
    }
    iosBuild = {
      bundleId: metadata.bundleId,
      deploymentTarget: String(metadata.deploymentTarget),
      buildConfiguration: metadata.buildConfiguration as "Debug" | "Release",
      signingStyle: metadata.signingStyle as "automatic" | "manual" | "ad_hoc" | "development",
      simulatorInstallVerified: metadata.simulatorInstallVerified === true,
      physicalDeviceVerified: false,
      xcodeVersion: String(metadata.xcodeVersion),
      ...(typeof metadata.sourceRepository === "string" ? { sourceRepository: String(metadata.sourceRepository) } : {}),
      ...(typeof metadata.sourceCommit === "string" ? { sourceCommit: String(metadata.sourceCommit) } : {}),
      ...(typeof metadata.sourceManifestSha256 === "string" ? { sourceManifestSha256: String(metadata.sourceManifestSha256) } : {}),
      ...(typeof metadata.sourceBundleSha256 === "string" ? { sourceBundleSha256: String(metadata.sourceBundleSha256) } : {}),
    };
  }

  const manifest: SoftwareArtifactManifest = {
    schemaVersion: 1, artifactId: randomUUID(), tenantId: request.tenantId,
    solutionJobId: request.jobId, kind: request.kind, target: request.target,
    format: request.format, displayName: request.displayName, version: request.version,
    sourceSha256: request.sourceSha256,
    projectSourceSha256: adapter.family === "android"
      ? String(request.sourceBundleSha256)
      : sha256(Buffer.from(JSON.stringify([...files].sort((a, b) => a.path.localeCompare(b.path))), "utf8")),
    buildRecipeSha256: String(value.buildRecipeSha256), toolchainImageDigest: image,
    artifactSha256: String(value.artifactSha256), sizeBytes: bytes.length,
    contentType: contentTypeFor(request.format),
    ...(typeof value.entrypoint === "string" ? { entrypoint: value.entrypoint } : {}),
    ...(androidBuild ? { androidBuild } : {}),
    ...(iosBuild ? { iosBuild } : {}),
    createdAt: new Date().toISOString(),
  };
  const checked = validateSoftwareArtifactManifest(manifest, { maxBytes: MAX_ARTIFACT_BYTES });
  if (!checked.valid || !checked.manifest) return { status: "BUILD_BLOCKED", reason: "TYPED_BUILDER_MANIFEST_REJECTED" };
  return { status: "BUILT", family: adapter.family, manifest: checked.manifest, bytes };
}

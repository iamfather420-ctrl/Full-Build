import { createHash } from "node:crypto";

export const SOFTWARE_ARTIFACT_KINDS = [
  "web_app", "mobile_app", "desktop_app", "api_service", "library",
  "cli_tool", "automation", "data_pipeline", "firmware",
  "operating_system", "system_component", "device_driver", "middleware",
  "compiler", "programming_tool", "cloud_service", "container_image",
] as const;
export type SoftwareArtifactKind = typeof SOFTWARE_ARTIFACT_KINDS[number];

export const SOFTWARE_ARTIFACT_TARGETS = [
  "browser", "android", "ios", "windows", "macos", "linux",
  "server", "container", "wasm", "embedded",
] as const;
export type SoftwareArtifactTarget = typeof SOFTWARE_ARTIFACT_TARGETS[number];

export const SOFTWARE_ARTIFACT_FORMATS = [
  "source_bundle", "zip", "tar_gzip", "apk", "aab", "ipa", "dmg",
  "exe", "msi", "deb", "rpm", "wheel", "npm_tarball", "jar", "wasm",
  "container_image_digest", "iso", "img",
] as const;
export type SoftwareArtifactFormat = typeof SOFTWARE_ARTIFACT_FORMATS[number];

export interface AndroidArtifactBuildMetadata {
  packageName: string;
  minSdkVersion: number;
  targetSdkVersion: number;
  nativeAbis: string[];
  signatureVerified: true;
  unitTestsPassed: true;
  unitTestCount: number;
  buildVariant: "debug" | "release";
  targetDevice: string;
  sourceRepository: string;
  sourceCommit: string;
  sourceManifestSha256: string;
  sourceBundleSha256: string;
}


export interface IosArtifactBuildMetadata {
  bundleId: string;
  deploymentTarget: string;
  buildConfiguration: "Debug" | "Release";
  signingStyle: "automatic" | "manual" | "ad_hoc" | "development";
  /** True only when the worker installed and launched the IPA on an iOS Simulator. */
  simulatorInstallVerified: boolean;
  /**
   * Must remain false until independent physical-device install/launch evidence exists.
   * Simulator success never implies physical-device verification.
   */
  physicalDeviceVerified: false;
  xcodeVersion: string;
  sourceRepository?: string;
  sourceCommit?: string;
  sourceManifestSha256?: string;
  sourceBundleSha256?: string;
}

export interface SoftwareArtifactManifest {
  schemaVersion: 1;
  artifactId: string;
  tenantId: string;
  solutionJobId: string;
  kind: SoftwareArtifactKind;
  target: SoftwareArtifactTarget;
  format: SoftwareArtifactFormat;
  displayName: string;
  version: string;
  sourceSha256: string;
  projectSourceSha256?: string;
  buildRecipeSha256: string;
  toolchainImageDigest?: string;
  artifactSha256: string;
  sizeBytes: number;
  contentType: "application/zip" | "application/octet-stream" | "application/json";
  entrypoint?: string;
  androidBuild?: AndroidArtifactBuildMetadata;
  iosBuild?: IosArtifactBuildMetadata;
  createdAt: string;
}

export interface SoftwareArtifactValidation {
  valid: boolean;
  errors: string[];
  manifest?: SoftwareArtifactManifest;
}

const SHA256 = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,119}$/;
const SAFE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const FORBIDDEN_AUTHORITY_KEYS = new Set([
  "executionAuthorized", "execution_authorized", "publicationAuthorized",
  "publication_authorized", "marketplaceAuthorized", "marketplace_authorized",
  "tenantRole", "tenant_role", "proofReceipt", "proof_receipt",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** Hashes exact bytes; callers must persist this digest with the immutable object reference. */
export function softwareArtifactSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Validates metadata only. It deliberately does not execute, install, publish,
 * authorize, or attest an artifact. Those are separate lifecycle authorities.
 */
export function validateSoftwareArtifactManifest(
  input: unknown,
  options: { maxBytes?: number } = {},
): SoftwareArtifactValidation {
  const errors: string[] = [];
  if (!isRecord(input)) return { valid: false, errors: ["manifest_must_be_object"] };

  for (const key of Object.keys(input)) {
    if (FORBIDDEN_AUTHORITY_KEYS.has(key)) errors.push("authority_field_not_permitted");
  }

  const requiredString = (key: string, pattern?: RegExp): string => {
    const value = input[key];
    if (typeof value !== "string" || !value.trim() || (pattern && !pattern.test(value))) {
      errors.push(`invalid_${key}`);
      return "";
    }
    return value;
  };

  const schemaVersion = input.schemaVersion;
  if (schemaVersion !== 1) errors.push("unsupported_schema_version");
  const artifactId = requiredString("artifactId", UUID);
  const tenantId = requiredString("tenantId");
  if (tenantId.length > 128) errors.push("invalid_tenantId");
  const solutionJobId = requiredString("solutionJobId", UUID);
  const kind = requiredString("kind");
  if (!(SOFTWARE_ARTIFACT_KINDS as readonly string[]).includes(kind)) errors.push("unsupported_kind");
  const target = requiredString("target");
  if (!(SOFTWARE_ARTIFACT_TARGETS as readonly string[]).includes(target)) errors.push("unsupported_target");
  const format = requiredString("format");
  if (!(SOFTWARE_ARTIFACT_FORMATS as readonly string[]).includes(format)) errors.push("unsupported_format");
  const displayName = requiredString("displayName", SAFE_NAME);
  const version = requiredString("version", SAFE_VERSION);
  const sourceSha256 = requiredString("sourceSha256", SHA256);
  let projectSourceSha256: string | undefined;
  if (input.projectSourceSha256 !== undefined) {
    projectSourceSha256 = requiredString("projectSourceSha256", SHA256);
  }
  const buildRecipeSha256 = requiredString("buildRecipeSha256", SHA256);
  let toolchainImageDigest: string | undefined;
  if (input.toolchainImageDigest !== undefined) {
    if (typeof input.toolchainImageDigest !== "string" ||
        !(/^(?:sha256:[a-f0-9]{64}|.+@sha256:[a-f0-9]{64})$/i.test(input.toolchainImageDigest))) {
      errors.push("invalid_toolchainImageDigest");
    } else toolchainImageDigest = input.toolchainImageDigest;
  }
  const artifactSha256 = requiredString("artifactSha256", SHA256);
  const sizeBytes = input.sizeBytes;
  const maxBytes = options.maxBytes ?? 40 * 1024 * 1024;
  if (!Number.isSafeInteger(sizeBytes) || (sizeBytes as number) < 1 || (sizeBytes as number) > maxBytes) {
    errors.push("invalid_sizeBytes");
  }
  const contentType = requiredString("contentType");
  if (!["application/zip", "application/octet-stream", "application/json"].includes(contentType)) {
    errors.push("unsupported_contentType");
  }
  const createdAt = requiredString("createdAt");
  if (createdAt && (!Number.isFinite(Date.parse(createdAt)) || !createdAt.endsWith("Z"))) {
    errors.push("invalid_createdAt");
  }
  let entrypoint: string | undefined;
  if (input.entrypoint !== undefined) {
    if (typeof input.entrypoint !== "string" || input.entrypoint.length > 240 ||
        input.entrypoint.startsWith("/") || input.entrypoint.includes("\\") ||
        input.entrypoint.split("/").some(part => !part || part === "." || part === ".." || part.startsWith("."))) {
      errors.push("invalid_entrypoint");
    } else entrypoint = input.entrypoint;
  }

  let androidBuild: AndroidArtifactBuildMetadata | undefined;
  if (input.androidBuild !== undefined) {
    const value = input.androidBuild;
    const allowedAbis = ["arm64-v8a", "armeabi-v7a", "x86", "x86_64"];
    if (!isRecord(value) ||
        typeof value.packageName !== "string" || !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(value.packageName) ||
        !Number.isInteger(value.minSdkVersion) || Number(value.minSdkVersion) < 1 || Number(value.minSdkVersion) > 35 ||
        !Number.isInteger(value.targetSdkVersion) || Number(value.targetSdkVersion) < 35 || Number(value.targetSdkVersion) > 36 ||
        !Array.isArray(value.nativeAbis) || value.nativeAbis.some(abi => typeof abi !== "string" || !allowedAbis.includes(abi)) ||
        (value.nativeAbis.length === 0 || !value.nativeAbis.includes("arm64-v8a")) ||
        value.signatureVerified !== true || value.unitTestsPassed !== true ||
        !Number.isInteger(value.unitTestCount) || Number(value.unitTestCount) < 1 || Number(value.unitTestCount) > 1000 ||
        !["debug", "release"].includes(String(value.buildVariant)) ||
         value.targetDevice !== "Motorola XT2417-1 fogo / Android 15 / ARM64" || value.packageName !== "com.uarefake.solvex" || Number(value.minSdkVersion) !== 26 || Number(value.targetSdkVersion) !== 35 || value.sourceRepository !== "iamfather420-ctrl/app-builder-workspace" || value.sourceCommit !== "af0b4df3708747bdd36530210e1f7777ea474de3" || typeof value.sourceManifestSha256 !== "string" || !SHA256.test(value.sourceManifestSha256) || typeof value.sourceBundleSha256 !== "string" || !SHA256.test(value.sourceBundleSha256)) {
      errors.push("invalid_androidBuild");
    } else {
      androidBuild = {
        packageName: value.packageName,
        minSdkVersion: Number(value.minSdkVersion),
        targetSdkVersion: Number(value.targetSdkVersion),
        nativeAbis: [...value.nativeAbis] as string[],
        signatureVerified: true,
        unitTestsPassed: true,
        unitTestCount: Number(value.unitTestCount),
        buildVariant: value.buildVariant as "debug" | "release",
        targetDevice: value.targetDevice as string,
        sourceRepository: value.sourceRepository as string,
        sourceCommit: value.sourceCommit as string,
        sourceManifestSha256: value.sourceManifestSha256 as string,
        sourceBundleSha256: value.sourceBundleSha256 as string,
      };
    }
  }
  if (kind === "mobile_app" && target === "android" && format === "apk" && !androidBuild) {
    errors.push("android_build_metadata_required");
  }
  if (kind === "mobile_app" && target === "android" && format === "apk" &&
      (!projectSourceSha256 || projectSourceSha256 !== androidBuild?.sourceBundleSha256 ||
       entrypoint !== "com.uarefake.solvex.MainActivity")) {
    errors.push("android_source_bundle_binding_mismatch");
  }

  let iosBuild: IosArtifactBuildMetadata | undefined;
  if (input.iosBuild !== undefined) {
    const value = input.iosBuild;
    if (!isRecord(value) ||
        typeof value.bundleId !== "string" || !/^[a-zA-Z][A-Za-z0-9-]*(\.[a-zA-Z][A-Za-z0-9-]*)+$/.test(value.bundleId) ||
        typeof value.deploymentTarget !== "string" || !/^\d+(?:\.\d+){0,2}$/.test(value.deploymentTarget) ||
        !["Debug", "Release"].includes(String(value.buildConfiguration)) ||
        !["automatic", "manual", "ad_hoc", "development"].includes(String(value.signingStyle)) ||
        typeof value.simulatorInstallVerified !== "boolean" ||
        value.physicalDeviceVerified !== false ||
        typeof value.xcodeVersion !== "string" || !/^\d+(?:\.\d+){0,2}/.test(value.xcodeVersion) ||
        value.xcodeVersion.length > 32) {
      errors.push("invalid_iosBuild");
    } else {
      iosBuild = {
        bundleId: value.bundleId,
        deploymentTarget: value.deploymentTarget,
        buildConfiguration: value.buildConfiguration as "Debug" | "Release",
        signingStyle: value.signingStyle as IosArtifactBuildMetadata["signingStyle"],
        simulatorInstallVerified: value.simulatorInstallVerified === true,
        physicalDeviceVerified: false,
        xcodeVersion: value.xcodeVersion,
        ...(typeof value.sourceRepository === "string" ? { sourceRepository: value.sourceRepository } : {}),
        ...(typeof value.sourceCommit === "string" ? { sourceCommit: value.sourceCommit } : {}),
        ...(typeof value.sourceManifestSha256 === "string" && SHA256.test(value.sourceManifestSha256)
          ? { sourceManifestSha256: value.sourceManifestSha256 } : {}),
        ...(typeof value.sourceBundleSha256 === "string" && SHA256.test(value.sourceBundleSha256)
          ? { sourceBundleSha256: value.sourceBundleSha256 } : {}),
      };
    }
  }
  if (kind === "mobile_app" && target === "ios" && format === "ipa" && !iosBuild) {
    errors.push("ios_build_metadata_required");
  }

  if (errors.length) return { valid: false, errors: [...new Set(errors)] };
  return {
    valid: true,
    errors: [],
    manifest: {
      schemaVersion: 1, artifactId, tenantId, solutionJobId,
      kind: kind as SoftwareArtifactKind, target: target as SoftwareArtifactTarget,
      format: format as SoftwareArtifactFormat, displayName, version,
      sourceSha256, ...(projectSourceSha256 ? { projectSourceSha256 } : {}), buildRecipeSha256, ...(toolchainImageDigest ? { toolchainImageDigest } : {}), artifactSha256,
      sizeBytes: sizeBytes as number,
      contentType: contentType as SoftwareArtifactManifest["contentType"],
      ...(entrypoint ? { entrypoint } : {}),
      ...(androidBuild ? { androidBuild } : {}),
      ...(iosBuild ? { iosBuild } : {}),
      createdAt,
    },
  };
}

/** Bind the manifest to the exact bytes read from private storage. */
export function verifySoftwareArtifactBytes(
  manifest: SoftwareArtifactManifest,
  bytes: Uint8Array,
): { verified: boolean; actualSha256: string; actualSizeBytes: number } {
  const actualSha256 = softwareArtifactSha256(bytes);
  return {
    verified: actualSha256 === manifest.artifactSha256 && bytes.byteLength === manifest.sizeBytes,
    actualSha256,
    actualSizeBytes: bytes.byteLength,
  };
}

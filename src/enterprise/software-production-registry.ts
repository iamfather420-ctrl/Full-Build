import {
  SOFTWARE_ARTIFACT_FORMATS,
  SOFTWARE_ARTIFACT_KINDS,
  SOFTWARE_ARTIFACT_TARGETS,
  type SoftwareArtifactFormat,
  type SoftwareArtifactKind,
  type SoftwareArtifactTarget,
} from "./software-artifact-contract.js";

/**
 * Capability registry, not an execution grant.
 * - implemented: a complete format-specific build recipe is wired and tested.
 * - source_packaging_only: safe source packaging exists; no native/runtime build is implied.
 * - adapter_ready: a typed isolated route exists for the declared tuple; its pinned image
 *   and real toolchain still must be provisioned and validated.
 * - product_specific_only: a builder exists only for a pinned first-party product/source snapshot; it is not a general customer-software builder.
 * - contract_only: vocabulary exists, but no matching production adapter route exists.
 */
export type SoftwareProductionStatus =
  | "implemented"
  | "source_packaging_only"
  | "adapter_ready"
  | "product_specific_only"
  | "contract_only";

export interface SoftwareProductionType {
  kind: SoftwareArtifactKind;
  label: string;
  targets: readonly SoftwareArtifactTarget[];
  formats: readonly SoftwareArtifactFormat[];
  /** Explicit supported tuples prevent invalid target/format cross-products. */
  targetFormatPairs?: readonly { target: SoftwareArtifactTarget; format: SoftwareArtifactFormat }[];
  status: SoftwareProductionStatus;
  builder: string;
  toolchains: readonly string[];
  executionEnvironment: string;
  verification: readonly string[];
  delivery: readonly ("download" | "install" | "run" | "deploy" | "publish")[];
}

export const SOFTWARE_PRODUCTION_TYPES: readonly SoftwareProductionType[] = [
  {
    kind: "web_app",
    label: "Web application",
    targets: ["browser"],
    formats: ["zip", "source_bundle"],
    status: "adapter_ready",
    builder: "platform-production-lifecycle; isolated web recipe",
    toolchains: ["node", "first-party zip packager"],
    executionEnvironment: "isolated workspace; independent verifier serves and fetches the built web artifact",
    verification: ["source and recipe SHA-256 binding", "ZIP structure and byte integrity", "safe paths and entrypoint", "tenant/job binding"],
    delivery: ["download", "deploy"],
  },
  {
    kind: "api_service",
    label: "API / backend service",
    targets: ["server"],
    formats: ["zip", "source_bundle"],
    status: "adapter_ready",
    builder: "isolated-software-builder",
    toolchains: ["bounded-source-packager"],
    executionEnvironment: "network-disabled Docker build sandbox; customer runtime not implied",
    verification: ["package manifest and entrypoint", "source and recipe SHA-256 binding", "ZIP structure and byte integrity", "tenant/job binding"],
    delivery: ["download", "deploy"],
  },
  {
    kind: "mobile_app",
    label: "Mobile application",
    targets: ["android", "ios"],
    formats: ["apk", "aab", "ipa", "source_bundle"],
    targetFormatPairs: [
      { target: "android", format: "apk" },
      { target: "android", format: "aab" },
      { target: "android", format: "source_bundle" },
      { target: "ios", format: "ipa" },
      { target: "ios", format: "source_bundle" },
    ],
    status: "product_specific_only",
    builder: "typed-isolated-adapter; Android toolchain image required",
    toolchains: ["Android SDK", "Gradle", "Xcode for iOS"],
    executionEnvironment: "isolated Android/iOS build workers; device/emulator validation separately required",
    verification: ["reproducible native build", "package signature and certificate policy", "manifest/entitlement review", "install and launch test"],
    delivery: ["download", "install"],
  },
  {
    kind: "desktop_app",
    label: "Desktop application",
    targets: ["windows", "macos", "linux"],
    formats: ["exe", "msi", "dmg", "deb", "rpm", "source_bundle"],
    status: "adapter_ready",
    builder: "typed-isolated-adapter; platform toolchain image required",
    toolchains: ["platform-specific compiler and packaging toolchain"],
    executionEnvironment: "isolated OS-specific build workers or reproducible cross-compilers",
    verification: ["package signature", "platform compatibility", "installer/uninstaller test", "sandbox launch test"],
    delivery: ["download", "install"],
  },
  {
    kind: "library",
    label: "Software library / SDK",
    targets: ["linux", "windows", "macos", "wasm"],
    formats: ["wheel", "npm_tarball", "jar", "wasm", "source_bundle"],
    status: "adapter_ready",
    builder: "typed-isolated-adapter; language toolchain image required",
    toolchains: ["language-specific compiler and package manager"],
    executionEnvironment: "network-disabled language-specific build sandboxes",
    verification: ["dependency lock and license review", "unit/API compatibility tests", "package integrity and provenance"],
    delivery: ["download", "publish"],
  },
  {
    kind: "cli_tool",
    label: "Command-line tool",
    targets: ["windows", "macos", "linux"],
    formats: ["exe", "deb", "rpm", "tar_gzip", "source_bundle"],
    status: "adapter_ready",
    builder: "typed-isolated-adapter; native toolchain image required",
    toolchains: ["language-specific compiler and packager"],
    executionEnvironment: "isolated target-specific build and test workers",
    verification: ["binary provenance", "CLI contract tests", "least-privilege runtime tests"],
    delivery: ["download", "install", "run"],
  },
  {
    kind: "automation",
    label: "Automation / workflow",
    targets: ["server", "container"],
    formats: ["zip", "tar_gzip", "container_image_digest", "source_bundle"],
    status: "contract_only",
    builder: "typed-isolated-adapter; workflow toolchain image required",
    toolchains: ["workflow runtime and container builder"],
    executionEnvironment: "isolated worker with explicit network and secret policy",
    verification: ["workflow policy checks", "secret-leak scan", "bounded integration tests", "container provenance"],
    delivery: ["download", "run", "deploy"],
  },
  {
    kind: "data_pipeline",
    label: "Data pipeline",
    targets: ["server", "container"],
    formats: ["zip", "tar_gzip", "container_image_digest", "source_bundle"],
    status: "contract_only",
    builder: "typed-isolated-adapter; pipeline toolchain image required",
    toolchains: ["language runtime", "pipeline scheduler", "container builder"],
    executionEnvironment: "isolated worker with synthetic fixtures and explicit data-access grants",
    verification: ["schema and data-contract tests", "privacy checks", "replay/idempotency tests", "container provenance"],
    delivery: ["download", "run", "deploy"],
  },
  {
    kind: "firmware",
    label: "Firmware",
    targets: ["embedded"],
    formats: ["tar_gzip", "source_bundle"],
    status: "adapter_ready",
    builder: "typed-isolated-adapter; cross-compiler image and hardware test required",
    toolchains: ["target-specific cross-compiler", "firmware packager"],
    executionEnvironment: "isolated cross-compilation worker; hardware-in-loop validation separately required",
    verification: ["target and memory-map checks", "reproducible build", "signed image verification", "hardware compatibility tests"],
    delivery: ["download"],
  },
  {
    kind: "operating_system",
    label: "Operating system",
    targets: ["linux", "windows"],
    formats: ["iso", "img", "tar_gzip", "source_bundle"],
    status: "adapter_ready",
    builder: "typed-isolated-adapter; OS image toolchain and VM test required",
    toolchains: ["OS build system", "kernel/toolchain", "image packager"],
    executionEnvironment: "dedicated isolated image-build worker and disposable VM test environment",
    verification: ["boot test", "kernel/config provenance", "image integrity", "update and rollback tests"],
    delivery: ["download", "install"],
  },
  {
    kind: "system_component",
    label: "System software / component",
    targets: ["linux", "windows", "macos"],
    formats: ["exe", "deb", "rpm", "tar_gzip", "source_bundle"],
    status: "contract_only",
    builder: "typed-isolated-adapter; system toolchain image required",
    toolchains: ["platform SDK", "native compiler", "system package builder"],
    executionEnvironment: "isolated platform-specific build and VM test workers",
    verification: ["privilege-boundary review", "ABI compatibility", "signature and rollback tests"],
    delivery: ["download", "install"],
  },
  {
    kind: "device_driver",
    label: "Device driver",
    targets: ["windows", "linux", "embedded"],
    formats: ["exe", "msi", "deb", "rpm", "tar_gzip", "source_bundle"],
    status: "contract_only",
    builder: "typed-isolated-adapter; driver toolchain and VM/device test required",
    toolchains: ["WDK or kernel headers", "target-specific compiler and signer"],
    executionEnvironment: "isolated build worker plus disposable VM/device test harness",
    verification: ["driver signing policy", "kernel/ABI compatibility", "static analysis", "safe attach/detach tests"],
    delivery: ["download", "install"],
  },
  {
    kind: "middleware",
    label: "Middleware",
    targets: ["server", "container"],
    formats: ["jar", "zip", "container_image_digest", "source_bundle"],
    status: "contract_only",
    builder: "typed-isolated-adapter; service toolchain image required",
    toolchains: ["language runtime", "service packager", "container builder"],
    executionEnvironment: "isolated service build and integration-test workers",
    verification: ["protocol compatibility", "authn/authz tests", "load and failure tests", "container provenance"],
    delivery: ["download", "run", "deploy"],
  },
  {
    kind: "compiler",
    label: "Compiler / interpreter",
    targets: ["windows", "macos", "linux", "wasm"],
    formats: ["exe", "deb", "rpm", "wasm", "tar_gzip", "source_bundle"],
    status: "contract_only",
    builder: "typed-isolated-adapter; compiler toolchain image required",
    toolchains: ["bootstrap compiler", "language toolchain", "reproducible build system"],
    executionEnvironment: "isolated compiler build worker and conformance-test sandbox",
    verification: ["compiler conformance suite", "reproducibility", "fuzz/property tests", "binary provenance"],
    delivery: ["download", "install", "run"],
  },
  {
    kind: "programming_tool",
    label: "Programming / developer tool",
    targets: ["windows", "macos", "linux", "wasm"],
    formats: ["exe", "msi", "dmg", "deb", "rpm", "wasm", "zip", "source_bundle"],
    status: "contract_only",
    builder: "typed-isolated-adapter; developer toolchain image required",
    toolchains: ["language runtime", "platform SDK", "application packager"],
    executionEnvironment: "isolated target-specific build and integration-test workers",
    verification: ["extension/plugin isolation", "API contract tests", "package provenance", "upgrade/rollback tests"],
    delivery: ["download", "install", "run"],
  },
  {
    kind: "cloud_service",
    label: "Cloud service",
    targets: ["server", "container"],
    formats: ["zip", "tar_gzip", "container_image_digest", "source_bundle"],
    status: "adapter_ready",
    builder: "typed-isolated-adapter; service toolchain image required",
    toolchains: ["service runtime", "container builder", "deployment packager"],
    executionEnvironment: "isolated build worker; deployment requires separate customer authorization",
    verification: ["API and tenant-isolation tests", "configuration/secret scan", "container provenance", "rollback test"],
    delivery: ["download", "deploy"],
  },
  {
    kind: "container_image",
    label: "Container image",
    targets: ["container"],
    formats: ["container_image_digest"],
    status: "adapter_ready",
    builder: "typed-isolated-adapter; OCI toolchain image required",
    toolchains: ["OCI image builder"],
    executionEnvironment: "rootless or hardened isolated OCI build worker",
    verification: ["image digest", "SBOM", "vulnerability policy", "provenance attestation"],
    delivery: ["download", "deploy", "publish"],
  },
] as const;

export function getSoftwareProductionType(kind: SoftwareArtifactKind): SoftwareProductionType {
  const entry = SOFTWARE_PRODUCTION_TYPES.find(item => item.kind === kind);
  if (!entry) throw new Error(`No software production registry entry for ${kind}`);
  return entry;
}

export function validateSoftwareProductionRegistry(): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const kinds = SOFTWARE_PRODUCTION_TYPES.map(item => item.kind);
  if (new Set(kinds).size !== kinds.length) errors.push("duplicate_software_production_kind");
  for (const kind of SOFTWARE_ARTIFACT_KINDS) {
    if (!kinds.includes(kind)) errors.push(`missing_registry_kind:${kind}`);
  }
  for (const item of SOFTWARE_PRODUCTION_TYPES) {
    if (!item.targets.length || !item.formats.length || !item.toolchains.length ||
        !item.verification.length || !item.executionEnvironment.trim()) {
      errors.push(`incomplete_registry_entry:${item.kind}`);
    }
    for (const target of item.targets) {
      if (!(SOFTWARE_ARTIFACT_TARGETS as readonly string[]).includes(target)) {
        errors.push(`unknown_target:${item.kind}:${target}`);
      }
    }
    for (const format of item.formats) {
      if (!(SOFTWARE_ARTIFACT_FORMATS as readonly string[]).includes(format)) {
        errors.push(`unknown_format:${item.kind}:${format}`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

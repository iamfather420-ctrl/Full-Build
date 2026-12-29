/**
 * SOLVEX Universal Operator Registry
 *
 * Single authoritative catalog for operator capabilities shared by
 * .space terminal and the unified APK. This module reports capability
 * and configuration readiness only — never authority, execution, or
 * fabricated verification evidence.
 *
 * Capability ≠ Authority ≠ Authorization ≠ Execution
 */

export const OPERATOR_IDS = [
  "ios",
  "android",
  "windows",
  "macos",
  "linux",
  "web",
  "api",
  "containers",
  "hardware_firmware",
] as const;

export type OperatorId = (typeof OPERATOR_IDS)[number];

/** Lifecycle statuses that surfaces must distinguish truthfully. */
export const OPERATOR_LIFECYCLE_STATUSES = [
  "SOURCE_PACKAGE_ONLY",
  "ROUTE_AVAILABLE",
  "BUILD_DISPATCHED",
  "BUILD_COMPLETED",
  "ARTIFACT_VERIFIED",
  "INSTALL_VERIFIED",
  "LAUNCH_VERIFIED",
  "PHYSICAL_DEVICE_VERIFIED",
  "MARKETPLACE_ELIGIBLE",
] as const;

export type OperatorLifecycleStatus = (typeof OPERATOR_LIFECYCLE_STATUSES)[number];

export type OperatorAvailability =
  | "UNAVAILABLE"
  | "ROUTE_AVAILABLE"
  | "WORKER_CONFIGURED"
  | "HEALTH_UNKNOWN";

export interface OperatorDefinition {
  id: OperatorId;
  displayName: string;
  platforms: readonly string[];
  capabilities: readonly string[];
  /** Env vars that must be present for a real worker path. */
  requiredEnv: readonly string[];
  /** Production adapter family when one exists in software-production-adapters. */
  adapterFamily?: "android" | "ios" | "desktop" | "services" | "systems" | "libraries";
  /** Highest lifecycle status this operator may claim without additional evidence. */
  maxClaimWithoutEvidence: OperatorLifecycleStatus;
}

export interface OperatorStatusReport {
  id: OperatorId;
  displayName: string;
  availability: OperatorAvailability;
  platforms: readonly string[];
  capabilities: readonly string[];
  missingEnv: string[];
  workerConfigured: boolean;
  /** Never true unless independent evidence exists; registry itself always false. */
  physicalDeviceVerified: false;
  maxClaimWithoutEvidence: OperatorLifecycleStatus;
  blockers: string[];
  adapterFamily?: string;
}

export const UNIVERSAL_OPERATORS: readonly OperatorDefinition[] = [
  {
    id: "ios",
    displayName: "iOS / iPadOS",
    platforms: ["ios", "ipados"],
    capabilities: [
      "ipa_production",
      "xcode_worker",
      "simulator_install",
      "simulator_launch",
      "signing_inspection",
    ],
    requiredEnv: [
      "SOLVEX_IOS_BUILDER_IMAGE",
      "SOLVEX_IOS_DOCKER_HOST",
      "SOLVEX_IOS_DOCKER_TLS_VERIFY",
      "SOLVEX_IOS_DOCKER_CERT_PATH",
    ],
    adapterFamily: "ios",
    maxClaimWithoutEvidence: "ROUTE_AVAILABLE",
  },
  {
    id: "android",
    displayName: "Android",
    platforms: ["android"],
    capabilities: [
      "apk_production",
      "aab_production",
      "emulator_install",
      "emulator_launch",
      "package_inspection",
    ],
    requiredEnv: [
      "SOLVEX_ANDROID_BUILDER_IMAGE",
      "SOLVEX_ANDROID_DOCKER_HOST",
      "SOLVEX_ANDROID_DOCKER_TLS_VERIFY",
      "SOLVEX_ANDROID_DOCKER_CERT_PATH",
    ],
    adapterFamily: "android",
    maxClaimWithoutEvidence: "ROUTE_AVAILABLE",
  },
  {
    id: "windows",
    displayName: "Windows",
    platforms: ["windows"],
    capabilities: ["native_build", "package_exe_msi", "vm_test"],
    requiredEnv: ["SOLVEX_DESKTOP_BUILDER_IMAGE", "DOCKER_HOST", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"],
    adapterFamily: "desktop",
    maxClaimWithoutEvidence: "ROUTE_AVAILABLE",
  },
  {
    id: "macos",
    displayName: "macOS",
    platforms: ["macos"],
    capabilities: ["native_build", "package_dmg", "vm_test"],
    requiredEnv: ["SOLVEX_DESKTOP_BUILDER_IMAGE", "DOCKER_HOST", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"],
    adapterFamily: "desktop",
    maxClaimWithoutEvidence: "ROUTE_AVAILABLE",
  },
  {
    id: "linux",
    displayName: "Linux",
    platforms: ["linux"],
    capabilities: ["native_build", "package_deb_rpm", "vm_test"],
    requiredEnv: ["SOLVEX_DESKTOP_BUILDER_IMAGE", "DOCKER_HOST", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"],
    adapterFamily: "desktop",
    maxClaimWithoutEvidence: "ROUTE_AVAILABLE",
  },
  {
    id: "web",
    displayName: "Web",
    platforms: ["browser"],
    capabilities: ["source_packaging", "browser_session", "interactive_test"],
    requiredEnv: [],
    maxClaimWithoutEvidence: "SOURCE_PACKAGE_ONLY",
  },
  {
    id: "api",
    displayName: "API / backend",
    platforms: ["server"],
    capabilities: ["service_build", "endpoint_test", "diagnostics"],
    requiredEnv: ["SOLVEX_SERVICE_BUILDER_IMAGE", "DOCKER_HOST", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"],
    adapterFamily: "services",
    maxClaimWithoutEvidence: "ROUTE_AVAILABLE",
  },
  {
    id: "containers",
    displayName: "Containers",
    platforms: ["container"],
    capabilities: ["oci_build", "isolated_execution"],
    requiredEnv: [],
    maxClaimWithoutEvidence: "SOURCE_PACKAGE_ONLY",
  },
  {
    id: "hardware_firmware",
    displayName: "Hardware / firmware",
    platforms: ["embedded"],
    capabilities: ["firmware_package", "isolated_hw_test"],
    requiredEnv: [],
    maxClaimWithoutEvidence: "SOURCE_PACKAGE_ONLY",
  },
] as const;

function digestPinned(image: string): boolean {
  return /^sha256:[a-f0-9]{64}$/i.test(image) || /@sha256:[a-f0-9]{64}$/i.test(image);
}

function envPresent(name: string): boolean {
  const v = process.env[name]?.trim() ?? "";
  if (!v) return false;
  if (name.endsWith("_IMAGE") || name.includes("BUILDER_IMAGE")) return digestPinned(v);
  if (name.endsWith("_HOST") || name === "DOCKER_HOST") return v.startsWith("tcp://");
  if (name.endsWith("_TLS_VERIFY") || name === "DOCKER_TLS_VERIFY") return v === "1";
  if (name.endsWith("_CERT_PATH") || name === "DOCKER_CERT_PATH") return v.length > 0;
  return true;
}

/**
 * Probe operator readiness from environment only.
 * Does not start workers, issue grants, or claim install/launch evidence.
 */
export function probeOperatorStatus(
  id: OperatorId,
  env: NodeJS.ProcessEnv = process.env,
): OperatorStatusReport {
  const def = UNIVERSAL_OPERATORS.find(op => op.id === id);
  if (!def) {
    return {
      id,
      displayName: id,
      availability: "UNAVAILABLE",
      platforms: [],
      capabilities: [],
      missingEnv: [],
      workerConfigured: false,
      physicalDeviceVerified: false,
      maxClaimWithoutEvidence: "SOURCE_PACKAGE_ONLY",
      blockers: ["UNKNOWN_OPERATOR"],
    };
  }

  const missingEnv = def.requiredEnv.filter(name => {
    const previous = process.env;
    // temporary swap for pure probe when custom env map provided
    return !((): boolean => {
      const v = (env[name] ?? "").trim();
      if (!v) return false;
      if (name.endsWith("_IMAGE") || name.includes("BUILDER_IMAGE")) return digestPinned(v);
      if (name.endsWith("_HOST") || name === "DOCKER_HOST") return v.startsWith("tcp://");
      if (name.endsWith("_TLS_VERIFY") || name === "DOCKER_TLS_VERIFY") return v === "1";
      if (name.endsWith("_CERT_PATH") || name === "DOCKER_CERT_PATH") return v.length > 0;
      return true;
    })();
  });

  const blockers: string[] = [];
  if (missingEnv.length) blockers.push("WORKER_ENV_INCOMPLETE");
  if (def.maxClaimWithoutEvidence === "SOURCE_PACKAGE_ONLY") {
    blockers.push("NO_COMPILED_ARTIFACT_RECIPE");
  }

  let availability: OperatorAvailability = "UNAVAILABLE";
  if (def.requiredEnv.length === 0 && def.maxClaimWithoutEvidence === "SOURCE_PACKAGE_ONLY") {
    availability = "UNAVAILABLE";
    if (!blockers.includes("NO_COMPILED_ARTIFACT_RECIPE")) blockers.push("NO_COMPILED_ARTIFACT_RECIPE");
  } else if (missingEnv.length === 0 && def.requiredEnv.length > 0) {
    availability = "WORKER_CONFIGURED";
  } else if (def.adapterFamily) {
    availability = "ROUTE_AVAILABLE";
  }

  return {
    id: def.id,
    displayName: def.displayName,
    availability,
    platforms: def.platforms,
    capabilities: def.capabilities,
    missingEnv,
    workerConfigured: missingEnv.length === 0 && def.requiredEnv.length > 0,
    physicalDeviceVerified: false,
    maxClaimWithoutEvidence: def.maxClaimWithoutEvidence,
    blockers,
    ...(def.adapterFamily ? { adapterFamily: def.adapterFamily } : {}),
  };
}

export function listOperatorStatuses(env: NodeJS.ProcessEnv = process.env): OperatorStatusReport[] {
  return OPERATOR_IDS.map(id => probeOperatorStatus(id, env));
}

export interface UniversalOperatorCatalog {
  schema: "SOLVEX_UNIVERSAL_OPERATOR_CATALOG_V1";
  operators: OperatorStatusReport[];
  routeAvailableCount: number;
  workerConfiguredCount: number;
  unavailableCount: number;
  /** Registry never asserts execution or device verification. */
  physicalDeviceVerifiedAny: false;
}

export function getUniversalOperatorCatalog(
  env: NodeJS.ProcessEnv = process.env,
): UniversalOperatorCatalog {
  const operators = listOperatorStatuses(env);
  return {
    schema: "SOLVEX_UNIVERSAL_OPERATOR_CATALOG_V1",
    operators,
    routeAvailableCount: operators.filter(o => o.availability === "ROUTE_AVAILABLE").length,
    workerConfiguredCount: operators.filter(o => o.availability === "WORKER_CONFIGURED").length,
    unavailableCount: operators.filter(o => o.availability === "UNAVAILABLE").length,
    physicalDeviceVerifiedAny: false,
  };
}

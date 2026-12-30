import type { SoftwareArtifactFormat, SoftwareArtifactKind, SoftwareArtifactTarget } from "./software-artifact-contract.js";
import type { SoftwareAdapterFamily } from "./software-production-adapters.js";

export const PLATFORM_RUNNERS = ["ubuntu", "windows", "macos"] as const;
export type PlatformRunner = typeof PLATFORM_RUNNERS[number];

export type PlatformCapabilityStatus = "DEMONSTRATED" | "NOT_DEMONSTRATED";

export interface PlatformProductionTarget {
  id: string;
  label: string;
  kind: SoftwareArtifactKind;
  target: SoftwareArtifactTarget;
  format: SoftwareArtifactFormat;
  family: SoftwareAdapterFamily;
  runner: PlatformRunner;
  requiredTools: readonly string[];
  infrastructureGap: string;
}

/**
 * Canonical Mission 6 targets. Registry membership is not a demonstrated build.
 * DEMONSTRATED requires a recorded real build and test run ID.
 */
export const PLATFORM_PRODUCTION_TARGETS: readonly PlatformProductionTarget[] = [
  {
    id: "web_app", label: "Web application", kind: "web_app", target: "browser", format: "zip",
    family: "services", runner: "ubuntu", requiredTools: ["node"],
    infrastructureGap: "Node.js runtime for isolated web artifact serve-and-fetch is unavailable.",
  },
  {
    id: "api_service", label: "API / backend service", kind: "api_service", target: "server", format: "zip",
    family: "services", runner: "ubuntu", requiredTools: ["node"],
    infrastructureGap: "Node.js runtime for isolated API execute-and-probe is unavailable.",
  },
  {
    id: "library_sdk", label: "Library / SDK npm tarball", kind: "library", target: "linux", format: "npm_tarball",
    family: "libraries", runner: "ubuntu", requiredTools: ["node", "npm"],
    infrastructureGap: "npm pack toolchain is unavailable.",
  },
  {
    id: "cli_linux", label: "Linux CLI", kind: "cli_tool", target: "linux", format: "tar_gzip",
    family: "desktop", runner: "ubuntu", requiredTools: ["gcc", "tar"],
    infrastructureGap: "Linux C compiler and tar are unavailable.",
  },
  {
    id: "linux_deb", label: "Linux DEB", kind: "desktop_app", target: "linux", format: "deb",
    family: "desktop", runner: "ubuntu", requiredTools: ["gcc", "dpkg-deb"],
    infrastructureGap: "dpkg-deb is unavailable.",
  },
  {
    id: "linux_rpm", label: "Linux RPM", kind: "desktop_app", target: "linux", format: "rpm",
    family: "desktop", runner: "ubuntu", requiredTools: ["gcc", "rpmbuild"],
    infrastructureGap: "rpmbuild is unavailable.",
  },
  {
    id: "oci_container", label: "OCI container image", kind: "container_image", target: "container", format: "container_image_digest",
    family: "services", runner: "ubuntu", requiredTools: ["gcc", "tar"],
    infrastructureGap: "OCI layout packaging tools are unavailable.",
  },
  {
    id: "wasm", label: "WebAssembly module", kind: "library", target: "wasm", format: "wasm",
    family: "libraries", runner: "ubuntu", requiredTools: ["clang", "wasm-ld", "node"],
    infrastructureGap: "clang wasm32 target and wasm-ld are unavailable.",
  },
  {
    id: "jar", label: "Java JAR", kind: "library", target: "linux", format: "jar",
    family: "libraries", runner: "ubuntu", requiredTools: ["javac", "jar", "java"],
    infrastructureGap: "JDK javac/jar/java are unavailable.",
  },
  {
    id: "android_apk", label: "Android APK", kind: "mobile_app", target: "android", format: "apk",
    family: "android", runner: "ubuntu", requiredTools: ["java"],
    infrastructureGap: "Android SDK (aapt2/d8/apksigner or Gradle) is unavailable.",
  },
  {
    id: "android_aab", label: "Android AAB", kind: "mobile_app", target: "android", format: "aab",
    family: "android", runner: "ubuntu", requiredTools: ["java"],
    infrastructureGap: "Android SDK/bundletool for AAB packaging is unavailable.",
  },
  {
    id: "windows_exe", label: "Windows EXE", kind: "desktop_app", target: "windows", format: "exe",
    family: "desktop", runner: "windows", requiredTools: [],
    infrastructureGap: "Windows runner with MSVC, MinGW, or .NET compiler is unavailable.",
  },
  {
    id: "windows_msi", label: "Windows MSI", kind: "desktop_app", target: "windows", format: "msi",
    family: "desktop", runner: "windows", requiredTools: [],
    infrastructureGap: "Windows MSI packager (WiX) is unavailable.",
  },
  {
    id: "macos_dmg", label: "macOS DMG", kind: "desktop_app", target: "macos", format: "dmg",
    family: "desktop", runner: "macos", requiredTools: ["clang", "hdiutil"],
    infrastructureGap: "macOS runner with clang and hdiutil is unavailable.",
  },
  {
    id: "ios_ipa", label: "iOS IPA", kind: "mobile_app", target: "ios", format: "ipa",
    family: "ios", runner: "macos", requiredTools: ["xcodebuild"],
    infrastructureGap: "macOS/Xcode is required to produce an IPA. Device-signed IPA also needs an Apple developer certificate.",
  },
  {
    id: "firmware", label: "Firmware / embedded", kind: "firmware", target: "embedded", format: "tar_gzip",
    family: "systems", runner: "ubuntu", requiredTools: ["arm-none-eabi-gcc", "tar"],
    infrastructureGap: "ARM none-eabi cross compiler is unavailable. Hardware-in-loop flash remains a separate gate.",
  },
  {
    id: "iso", label: "ISO image", kind: "operating_system", target: "linux", format: "iso",
    family: "systems", runner: "ubuntu", requiredTools: [],
    infrastructureGap: "ISO packager is unavailable.",
  },
  {
    id: "img", label: "IMG disk image", kind: "operating_system", target: "linux", format: "img",
    family: "systems", runner: "ubuntu", requiredTools: [],
    infrastructureGap: "IMG packager is unavailable.",
  },
] as const;

export function getPlatformProductionTarget(id: string): PlatformProductionTarget | undefined {
  return PLATFORM_PRODUCTION_TARGETS.find(item => item.id === id);
}

export function matchPlatformProductionTarget(input: {
  kind: string; target: string; format: string;
}): PlatformProductionTarget | undefined {
  return PLATFORM_PRODUCTION_TARGETS.find(item =>
    item.kind === input.kind && item.target === input.target && item.format === input.format,
  );
}

export function platformTargetsForRunner(runner: PlatformRunner): PlatformProductionTarget[] {
  return PLATFORM_PRODUCTION_TARGETS.filter(item => item.runner === runner);
}

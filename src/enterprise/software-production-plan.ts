import type { SoftwareArtifactFormat, SoftwareArtifactKind, SoftwareArtifactTarget } from "./software-artifact-contract.js";
import { SOFTWARE_PRODUCTION_ADAPTERS, type SoftwareAdapterFamily } from "./software-production-adapters.js";
import { SOFTWARE_PRODUCTION_TYPES } from "./software-production-registry.js";

export interface SoftwareProductionOutputRequest {
  outputId: string;
  kind: SoftwareArtifactKind;
  target: SoftwareArtifactTarget;
  format: SoftwareArtifactFormat;
}

export type SoftwareProductionOutputPlan =
  | (SoftwareProductionOutputRequest & { status: "SOURCE_PACKAGE_ONLY"; reason: "NO_COMPILED_ARTIFACT_RECIPE" })
  | (SoftwareProductionOutputRequest & { status: "ROUTE_AVAILABLE"; family: SoftwareAdapterFamily; imageEnv: string; note: "IMAGE_AND_TOOLCHAIN_MUST_BE_VERIFIED_AT_BUILD_TIME" })
  | (SoftwareProductionOutputRequest & { status: "BLOCKED"; reason: "UNKNOWN_SOFTWARE_TYPE" | "TARGET_FORMAT_NOT_DECLARED" | "NO_MATCHING_BUILDER_ROUTE" });

export interface SoftwareProductionPlan {
  schema: "SOLVEX_SOFTWARE_PRODUCTION_PLAN_V1";
  outputs: SoftwareProductionOutputPlan[];
  requestedCount: number;
  routeAvailableCount: number;
  sourcePackageOnlyCount: number;
  blockedCount: number;
  allOutputsRoutable: boolean;
}

/**
 * Plans each requested artifact independently after solution synthesis.
 * This is a dispatch preview, not a build, execution grant, or authorization.
 * It never substitutes a different target or falls back to generic packaging.
 */
export function planSoftwareProduction(
  requests: readonly SoftwareProductionOutputRequest[],
): SoftwareProductionPlan {
  const outputs = requests.map((request): SoftwareProductionOutputPlan => {
    const type = SOFTWARE_PRODUCTION_TYPES.find(item => item.kind === request.kind);
    if (!type) return { ...request, status: "BLOCKED", reason: "UNKNOWN_SOFTWARE_TYPE" };
    const tupleDeclared = type.targetFormatPairs
      ? type.targetFormatPairs.some(pair => pair.target === request.target && pair.format === request.format)
      : type.targets.includes(request.target) && type.formats.includes(request.format);
    if (!tupleDeclared) {
      return { ...request, status: "BLOCKED", reason: "TARGET_FORMAT_NOT_DECLARED" };
    }
    if (type.status === "source_packaging_only" && request.format === "source_bundle") {
      return { ...request, status: "SOURCE_PACKAGE_ONLY", reason: "NO_COMPILED_ARTIFACT_RECIPE" };
    }
    const adapter = SOFTWARE_PRODUCTION_ADAPTERS.find(candidate =>
      candidate.kinds.includes(request.kind) &&
      candidate.targets.includes(request.target) &&
      candidate.formats.includes(request.format),
    );
    if (!adapter) return { ...request, status: "BLOCKED", reason: "NO_MATCHING_BUILDER_ROUTE" };
    return {
      ...request,
      status: "ROUTE_AVAILABLE",
      family: adapter.family,
      imageEnv: adapter.imageEnv,
      note: "IMAGE_AND_TOOLCHAIN_MUST_BE_VERIFIED_AT_BUILD_TIME",
    };
  });
  const routeAvailableCount = outputs.filter(item => item.status === "ROUTE_AVAILABLE").length;
  const sourcePackageOnlyCount = outputs.filter(item => item.status === "SOURCE_PACKAGE_ONLY").length;
  const blockedCount = outputs.filter(item => item.status === "BLOCKED").length;
  return {
    schema: "SOLVEX_SOFTWARE_PRODUCTION_PLAN_V1",
    outputs,
    requestedCount: outputs.length,
    routeAvailableCount,
    sourcePackageOnlyCount,
    blockedCount,
    allOutputsRoutable: outputs.length > 0 && routeAvailableCount === outputs.length,
  };
}

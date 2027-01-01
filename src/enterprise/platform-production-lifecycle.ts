import { randomUUID } from "node:crypto";
import {
  INDEPENDENT_VERIFIER_ID,
  PLATFORM_BUILDER_ID,
  verifyPlatformArtifactIndependently,
  type ArtifactIndependentVerificationResult,
} from "./artifact-independent-verification.js";
import { recipeDigest, runPlatformBuildRecipe, type VerifiedSolutionInput } from "./platform-build-recipes.js";
import {
  matchPlatformProductionTarget,
  type PlatformProductionTarget,
} from "./platform-production-catalog.js";
import { sha256Hex } from "./platform-packaging.js";

export interface PlatformProductionRequest {
  tenantId: string;
  jobId: string;
  sourceSha256: string;
  kind: string;
  target: string;
  format: string;
  displayName: string;
  version: string;
  verification: {
    status: "VERIFIED" | "NOT_VERIFIED" | "FAILED";
    contract: "PROBLEM_SOLUTION_VARIABLES";
  };
  solution: VerifiedSolutionInput & Record<string, unknown>;
  variables: { title: string; description: string } & Record<string, unknown>;
}

export type PlatformProductionLifecycleResult =
  | { status: "BUILD_BLOCKED"; reason: string; publishable: false }
  | {
      status: "COMPLETED";
      target: PlatformProductionTarget;
      artifactName: string;
      bytes: Buffer;
      artifactSha256: string;
      provenance: Record<string, unknown>;
      platformTests: { passed: boolean; token: string };
      verification: ArtifactIndependentVerificationResult;
      publishable: boolean;
      lifecycle: "JIT_PLATFORM_PRODUCTION";
    };

function blocked(reason: string): PlatformProductionLifecycleResult {
  return { status: "BUILD_BLOCKED", reason, publishable: false };
}

function verifiedSolutionReady(request: PlatformProductionRequest): string | null {
  if (request.verification.contract !== "PROBLEM_SOLUTION_VARIABLES") {
    return "PROBLEM_SOLUTION_VARIABLES_CONTRACT_REQUIRED";
  }
  if (request.verification.status === "FAILED") {
    return "PROBLEM_SOLUTION_VARIABLES_VERIFICATION_FAILED";
  }
  if (request.verification.status !== "VERIFIED") {
    return "PROBLEM_SOLUTION_VARIABLES_VERIFICATION_REQUIRED";
  }
  if (!request.solution || typeof request.solution.solutionId !== "string" || !request.solution.solutionId.trim()) {
    return "VERIFIED_SOLUTION_REQUIRED";
  }
  if (!request.variables || typeof request.variables.title !== "string" || !request.variables.title.trim() ||
      typeof request.variables.description !== "string" || !request.variables.description.trim()) {
    return "PROBLEM_VARIABLES_REQUIRED";
  }
  if (!request.tenantId.trim() || request.tenantId.length > 128) return "TENANT_REQUIRED";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.jobId)) {
    return "JOB_ID_INVALID";
  }
  if (!/^[a-f0-9]{64}$/.test(request.sourceSha256)) return "SOURCE_DIGEST_INVALID";
  return null;
}

/**
 * Canonical JIT platform-production lifecycle:
 * independently verified solution + variables -> solution-specific toolchain ->
 * isolated build -> real platform acceptance tests -> checksum/provenance ->
 * independent artifact verification -> completed product.
 * Unverified candidates never enter this production lifecycle or produce artifacts.
 */
export async function runPlatformProductionLifecycle(
  request: PlatformProductionRequest,
): Promise<PlatformProductionLifecycleResult> {
  const gate = verifiedSolutionReady(request);
  if (gate) return blocked(gate);
  const target = matchPlatformProductionTarget(request);
  if (!target) return blocked("PLATFORM_TARGET_NOT_DECLARED");

  let built;
  try {
    built = await runPlatformBuildRecipe({
      target,
      solution: {
        solutionId: request.solution.solutionId,
        recommendation: String(request.solution.recommendation ?? request.variables.title),
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "PLATFORM_BUILD_FAILED";
    return blocked(reason.slice(0, 180));
  }

  const artifactSha256 = sha256Hex(built.bytes);
  const provenance = {
    schema: "SOLVEX_PLATFORM_ARTIFACT_PROVENANCE_V1",
    artifactId: randomUUID(),
    tenantId: request.tenantId,
    jobId: request.jobId,
    sourceSha256: request.sourceSha256,
    solutionId: request.solution.solutionId,
    kind: target.kind,
    target: target.target,
    format: target.format,
    builderId: PLATFORM_BUILDER_ID,
    recipeSha256: recipeDigest(),
    toolchain: built.toolchain,
    artifactSha256,
    sizeBytes: built.bytes.length,
    expectedRuntimeToken: built.expectedRuntimeToken,
    createdAt: new Date().toISOString(),
  };

  const verification = await verifyPlatformArtifactIndependently({
    target,
    artifactName: built.artifactName,
    bytes: built.bytes,
    expectedSha256: artifactSha256,
    provenance: {
      tenantId: request.tenantId,
      jobId: request.jobId,
      sourceSha256: request.sourceSha256,
      solutionId: request.solution.solutionId,
      builderId: PLATFORM_BUILDER_ID,
      recipeSha256: recipeDigest(),
      toolchain: built.toolchain,
    },
    expectedRuntimeToken: built.expectedRuntimeToken,
    acceptance: {
      requireRuntimeToken: true,
      requireChecksumMatch: true,
      requireProvenance: true,
    },
  });

  if (verification.verifierId === PLATFORM_BUILDER_ID || verification.verifierId !== INDEPENDENT_VERIFIER_ID) {
    return blocked("INDEPENDENT_VERIFIER_IDENTITY_INVALID");
  }
  if (verification.verdict !== "PASSED" || verification.publishable !== true ||
      verification.checks.functional !== "PASSED") {
    return blocked("INDEPENDENT_ARTIFACT_VERIFICATION_FAILED");
  }

  return {
    status: "COMPLETED",
    target,
    artifactName: built.artifactName,
    bytes: built.bytes,
    artifactSha256,
    provenance,
    platformTests: {
      passed: verification.checks.functional === "PASSED",
      token: built.expectedRuntimeToken,
    },
    verification,
    publishable: true,
    lifecycle: "JIT_PLATFORM_PRODUCTION",
  };
}

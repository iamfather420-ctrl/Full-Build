import { digestCanonical, sha256Hex } from "./marketplace-canonical.js";
import { executeMarketplaceArtifactIsolated, type IsolatedExecutionReceipt } from "./marketplace-isolated-execution.js";
import { runMarketplaceProductChecks, type ProductCheckReport } from "./marketplace-product-checks.js";

export interface IndependentProductVerdict {
  verdict: "VERIFIED" | "REJECTED";
  verifierId: string;
  generatorId: string;
  artifactSha256: string;
  evidenceSha256: string;
  execution: IsolatedExecutionReceipt;
  checks: ProductCheckReport;
  reason: string | null;
}

export async function verifyMarketplaceProductIndependently(input: {
  bytes: Uint8Array;
  expectedSha256: string;
  format: string;
  generatorId: string;
  verifierId: string;
  generatorClaimedVerdict?: string;
}): Promise<IndependentProductVerdict> {
  if (!input.verifierId || !input.generatorId || input.verifierId === input.generatorId) {
    return rejected(input, "VERIFIER_IDENTITY_MUST_DIFFER_FROM_GENERATOR");
  }
  const artifactSha256 = sha256Hex(input.bytes);
  if (artifactSha256 !== input.expectedSha256) {
    return rejected(input, "INDEPENDENT_DIGEST_MISMATCH");
  }
  const execution = await executeMarketplaceArtifactIsolated({
    bytes: input.bytes,
    expectedSha256: input.expectedSha256,
    format: input.format,
    testInput: { probe: true, independent: true },
  });
  const checks = runMarketplaceProductChecks({
    bytes: input.bytes,
    expectedSha256: input.expectedSha256,
    format: input.format,
    execution,
  });
  const evidenceSha256 = digestCanonical({
    artifactSha256,
    execution,
    checks: checks.checks,
    sbom: checks.sbom,
  });
  if (!checks.passed) {
    return {
      verdict: "REJECTED",
      verifierId: input.verifierId,
      generatorId: input.generatorId,
      artifactSha256,
      evidenceSha256,
      execution,
      checks,
      reason: checks.checks.find(check => check.mandatory && !check.passed)?.detail ?? "MANDATORY_CHECK_FAILED",
    };
  }
  return {
    verdict: "VERIFIED",
    verifierId: input.verifierId,
    generatorId: input.generatorId,
    artifactSha256,
    evidenceSha256,
    execution,
    checks,
    reason: null,
  };
}

function rejected(
  input: { bytes: Uint8Array; expectedSha256: string; generatorId: string; verifierId: string },
  reason: string,
): IndependentProductVerdict {
  const artifactSha256 = sha256Hex(input.bytes);
  return {
    verdict: "REJECTED",
    verifierId: input.verifierId,
    generatorId: input.generatorId,
    artifactSha256,
    evidenceSha256: digestCanonical({ artifactSha256, reason }),
    execution: {
      executed: false,
      runtime: "NONE",
      artifactSha256,
      durationMs: 0,
      result: null,
      error: reason,
      guestExecutionUsed: false,
    },
    checks: {
      passed: false,
      checks: [{ name: "independent_precondition", mandatory: true, passed: false, detail: reason }],
      sbom: { format: "SOLVEX_LOCAL_SBOM_V1", components: [] },
      secretsFound: [],
    },
    reason,
  };
}

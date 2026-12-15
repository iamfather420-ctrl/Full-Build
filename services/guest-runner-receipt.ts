import { buildGuestTestInputEvidence } from "../src/enterprise/guest-input-evidence.js";
import type { SandboxResult } from "../src/security/IsolatedExecutionSandbox.js";

type GuestExecutionClaims = {
  tenant_id: string;
  session_id: string;
  run_id: string;
  product_id: string;
  artifact_sha256: string;
  sandbox_image: string;
  sandbox_policy_sha256: string;
};

export function buildGuestExecutionReceipt(
  claims: GuestExecutionClaims,
  testInput: Record<string, unknown>,
  result: SandboxResult,
  executionDurationMs: number,
  fingerprintKey: string,
) {
  const output = result.output.slice(0, 64 * 1024);
  return {
    state: result.passed ? "GUEST_TEST_PASSED" : "GUEST_TEST_FAILED",
    passed: result.passed,
    tenantId: claims.tenant_id,
    sessionId: claims.session_id,
    runId: claims.run_id,
    productId: claims.product_id,
    artifactSha256: claims.artifact_sha256,
    sourceSha256: claims.artifact_sha256,
    sandboxImage: claims.sandbox_image,
    sandboxPolicySha256: claims.sandbox_policy_sha256,
    runner: "DIGEST_PINNED_NETWORKLESS_READONLY_CONTAINER",
    testInputEvidence: buildGuestTestInputEvidence(testInput, fingerprintKey),
    executionDurationMs,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    oomKilled: result.oomKilled,
    memoryLimitBytes: result.memoryLimitBytes,
    output,
    error: result.error ?? null,
    independentVerification: "NOT_PERFORMED",
    verificationStatus: "AWAITING_VERIFICATION",
    releaseAuthorized: false,
    marketplaceAuthorized: false,
    paymentsEnabled: false,
  };
}

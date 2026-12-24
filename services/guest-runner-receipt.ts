import { createHash } from "node:crypto";
import { buildGuestTestInputEvidence } from "../src/enterprise/guest-input-evidence.js";
import type { LifecycleEvent } from "./guest-runner-operations.js";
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

type GuestReceiptMeta = {
  runnerId: string;
  startedAt: string;
  finishedAt: string;
  isolationPolicyVersion: string;
  lifecycle: LifecycleEvent[];
};

export function buildGuestExecutionReceipt(
  claims: GuestExecutionClaims,
  testInput: Record<string, unknown>,
  result: SandboxResult,
  executionDurationMs: number,
  fingerprintKey: string,
  meta?: GuestReceiptMeta,
) {
  const output = result.output.slice(0, 64 * 1024);
  return {
    state: result.passed ? "GUEST_TEST_PASSED" : result.timedOut ? "GUEST_TEST_TIMED_OUT" : "GUEST_TEST_FAILED",
    passed: result.passed,
    tenantId: claims.tenant_id,
    sessionId: claims.session_id,
    runId: claims.run_id,
    productId: claims.product_id,
    artifactSha256: claims.artifact_sha256,
    sourceSha256: claims.artifact_sha256,
    sandboxImage: claims.sandbox_image,
    sandboxPolicySha256: claims.sandbox_policy_sha256,
    isolationPolicyVersion: meta?.isolationPolicyVersion ?? claims.sandbox_policy_sha256,
    runner: "DIGEST_PINNED_NETWORKLESS_READONLY_CONTAINER",
    ...(meta ? { runnerId: meta.runnerId, startedAt: meta.startedAt, finishedAt: meta.finishedAt, lifecycle: meta.lifecycle } : {}),
    testInputEvidence: buildGuestTestInputEvidence(testInput, fingerprintKey),
    executionDurationMs,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    oomKilled: result.oomKilled,
    memoryLimitBytes: result.memoryLimitBytes,
    enforcedLimits: {
      memoryBytes: result.memoryLimitBytes,
      timeoutMs: 20_000,
      pidsLimit: 32,
      cpuCount: 1,
      network: "none",
      user: "65534:65534",
      readOnlyRoot: true,
      capabilities: "ALL_DROPPED",
      pull: "never",
    },
    outputSha256: createHash("sha256").update(output).digest("hex"),
    output,
    error: result.error ?? null,
    independentVerification: "NOT_PERFORMED",
    verificationStatus: "AWAITING_VERIFICATION",
    releaseAuthorized: false,
    marketplaceAuthorized: false,
    paymentsEnabled: false,
  };
}

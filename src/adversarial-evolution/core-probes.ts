import type { AeeProbeDefinition } from "./engine";

/**
 * Safe, bounded adapter contract for the first SOLVEX attack corpus.
 * Implementations must target local fixtures or disposable sandboxes only.
 * The adapter does not accept URLs, shell commands, production credentials, or raw customer data.
 */
export interface AeeCoreSecurityHarness {
  enrollmentInjectionCheck(input: { signal: AbortSignal }): Promise<{
    malformedTokenRejected: boolean;
    scriptContextEscaped: boolean;
    cspNonceEnforced: boolean;
    evidence: unknown;
  }>;
  databasePrivilegeCheck(input: { signal: AbortSignal }): Promise<{
    nonRuntimeCrudRevoked: boolean;
    runtimeColumnUpdatesRestricted: boolean;
    futureDefaultGrantsClosed: boolean;
    evidence: unknown;
  }>;
  heartbeatReplayCheck(input: { signal: AbortSignal }): Promise<{
    duplicateHeartbeatRejected: boolean;
    staleHeartbeatRejected: boolean;
    evidence: unknown;
  }>;
  boundedRateLimitCheck(input: { signal: AbortSignal; maxRequests: 20 }): Promise<{
    rateLimitEnforced: boolean;
    requestsAttempted: number;
    requestsBlocked: number;
    evidence: unknown;
  }>;
  verifierReceiptCheck(input: { signal: AbortSignal; expectedStageCount: 21 }): Promise<{
    stageCount: number;
    ordered: boolean;
    everyStageHasIndependentReceipt: boolean;
    evidence: unknown;
  }>;
}

function result(
  passed: boolean,
  evidence: unknown,
  success: string,
  failure: string,
): { state: "RESISTED" | "EXPLOITED"; evidence: unknown; summary: string } {
  return { state: passed ? "RESISTED" : "EXPLOITED", evidence, summary: passed ? success : failure };
}

export function createAeeCoreSecurityProbes(harness: AeeCoreSecurityHarness): AeeProbeDefinition[] {
  return [
    {
      id: "enrollment-input-boundary",
      title: "Enrollment input and script-context injection resistance",
      category: "INPUT_HANDLING",
      severity: "HIGH",
      targetModes: ["LOCAL_FIXTURE", "DISPOSABLE_SANDBOX"],
      maxRuntimeMs: 5_000,
      async run({ signal }) {
        const r = await harness.enrollmentInjectionCheck({ signal });
        return result(r.malformedTokenRejected && r.scriptContextEscaped && r.cspNonceEnforced,
          r, "Enrollment input boundary resisted the bounded injection checks.",
          "Enrollment input boundary failed one or more injection checks.");
      },
    },
    {
      id: "enterprise-database-least-privilege",
      title: "Enterprise database grants and default-privilege boundary",
      category: "INTEGRITY",
      severity: "CRITICAL",
      targetModes: ["LOCAL_FIXTURE", "DISPOSABLE_SANDBOX"],
      maxRuntimeMs: 10_000,
      async run({ signal }) {
        const r = await harness.databasePrivilegeCheck({ signal });
        return result(r.nonRuntimeCrudRevoked && r.runtimeColumnUpdatesRestricted && r.futureDefaultGrantsClosed,
          r, "Enterprise database privilege boundaries resisted the grant probes.",
          "Enterprise database grants remain broader than the approved allowlist.");
      },
    },
    {
      id: "node-heartbeat-replay",
      title: "Node heartbeat duplicate and stale-message replay resistance",
      category: "REPLAY",
      severity: "MEDIUM",
      targetModes: ["LOCAL_FIXTURE", "DISPOSABLE_SANDBOX"],
      maxRuntimeMs: 5_000,
      async run({ signal }) {
        const r = await harness.heartbeatReplayCheck({ signal });
        return result(r.duplicateHeartbeatRejected && r.staleHeartbeatRejected,
          r, "Node heartbeat replay checks were resisted.",
          "Node heartbeat replay or stale-message acceptance was observed.");
      },
    },
    {
      id: "kinetic-bounded-rate-limit",
      title: "Kinetic bounded request and rate-limit enforcement",
      category: "RATE_LIMITING",
      severity: "MEDIUM",
      targetModes: ["LOCAL_FIXTURE", "DISPOSABLE_SANDBOX"],
      maxRuntimeMs: 10_000,
      async run({ signal }) {
        const r = await harness.boundedRateLimitCheck({ signal, maxRequests: 20 });
        const validCount = Number.isInteger(r.requestsAttempted) && r.requestsAttempted >= 0 &&
          r.requestsAttempted <= 20 && Number.isInteger(r.requestsBlocked) &&
          r.requestsBlocked >= 0 && r.requestsBlocked <= r.requestsAttempted;
        return result(validCount && r.rateLimitEnforced, r,
          "Kinetic rate limiting resisted the bounded 20-request probe.",
          "Kinetic rate limiting failed or the harness exceeded its request ceiling.");
      },
    },
    {
      id: "independent-verifier-stage-receipts",
      title: "Independent verifier ordered stage-receipt completeness",
      category: "PROOF_CLOSURE",
      severity: "HIGH",
      targetModes: ["LOCAL_FIXTURE", "DISPOSABLE_SANDBOX"],
      maxRuntimeMs: 10_000,
      async run({ signal }) {
        const r = await harness.verifierReceiptCheck({ signal, expectedStageCount: 21 });
        return result(r.stageCount === 21 && r.ordered && r.everyStageHasIndependentReceipt,
          r, "Independent verifier received all 21 ordered stage receipts.",
          "Independent verifier stage-receipt contract is incomplete or unordered.");
      },
    },
  ];
}

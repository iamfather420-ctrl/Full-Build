import {
  PLATFORM_PRODUCTION_TARGETS,
  type PlatformCapabilityStatus,
  type PlatformProductionTarget,
} from "./platform-production-catalog.js";

export interface PlatformCapabilityEvidence {
  targetId: string;
  status: PlatformCapabilityStatus;
  artifactName?: string;
  artifactSha256?: string;
  runId?: string;
  runUrl?: string;
  testRunId?: string;
  gap?: string;
}

export interface PlatformCapabilityRecord extends PlatformProductionTarget {
  targetId: string;
  status: PlatformCapabilityStatus;
  artifactName: string | null;
  artifactSha256: string | null;
  runId: string | null;
  testRunId: string | null;
  gap: string | null;
}

const SHA256 = /^[a-f0-9]{64}$/;
const RUN_ID = /^[0-9]{5,20}$/;

function demonstrated(evidence: PlatformCapabilityEvidence | undefined): boolean {
  return Boolean(
    evidence &&
    evidence.status === "DEMONSTRATED" &&
    typeof evidence.artifactSha256 === "string" && SHA256.test(evidence.artifactSha256) &&
    typeof evidence.runId === "string" && RUN_ID.test(evidence.runId) &&
    typeof evidence.testRunId === "string" && RUN_ID.test(evidence.testRunId) &&
    typeof evidence.artifactName === "string" && evidence.artifactName.length > 0,
  );
}

/**
 * Capability is DEMONSTRATED only with a recorded real build checksum and CI run IDs.
 * An adapter interface, recipe, or local unit test is never enough.
 */
export function evaluatePlatformCapabilities(
  evidence: readonly PlatformCapabilityEvidence[] = [],
): PlatformCapabilityRecord[] {
  const byId = new Map(evidence.map(item => [item.targetId, item]));
  return PLATFORM_PRODUCTION_TARGETS.map(target => {
    const recorded = byId.get(target.id);
    if (demonstrated(recorded) && recorded) {
      return {
        ...target,
        targetId: target.id,
        status: "DEMONSTRATED",
        artifactName: recorded.artifactName ?? null,
        artifactSha256: recorded.artifactSha256 ?? null,
        runId: recorded.runId ?? null,
        testRunId: recorded.testRunId ?? null,
        gap: null,
      };
    }
    return {
      ...target,
      targetId: target.id,
      status: "NOT_DEMONSTRATED",
      artifactName: recorded?.artifactName ?? null,
      artifactSha256: recorded?.artifactSha256 && SHA256.test(recorded.artifactSha256) ? recorded.artifactSha256 : null,
      runId: recorded?.runId && RUN_ID.test(recorded.runId) ? recorded.runId : null,
      testRunId: recorded?.testRunId && RUN_ID.test(recorded.testRunId) ? recorded.testRunId : null,
      gap: recorded?.gap?.trim() || target.infrastructureGap,
    };
  });
}

export function loadPlatformCapabilityEvidence(raw: unknown): PlatformCapabilityEvidence[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const records = (raw as { records?: unknown }).records;
  if (!Array.isArray(records)) return [];
  const out: PlatformCapabilityEvidence[] = [];
  for (const item of records) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const value = item as Record<string, unknown>;
    if (typeof value.targetId !== "string") continue;
    out.push({
      targetId: value.targetId,
      status: value.status === "DEMONSTRATED" ? "DEMONSTRATED" : "NOT_DEMONSTRATED",
      ...(typeof value.artifactName === "string" ? { artifactName: value.artifactName } : {}),
      ...(typeof value.artifactSha256 === "string" ? { artifactSha256: value.artifactSha256 } : {}),
      ...(typeof value.runId === "string" ? { runId: value.runId } : {}),
      ...(typeof value.runUrl === "string" ? { runUrl: value.runUrl } : {}),
      ...(typeof value.testRunId === "string" ? { testRunId: value.testRunId } : {}),
      ...(typeof value.gap === "string" ? { gap: value.gap } : {}),
    });
  }
  return out;
}

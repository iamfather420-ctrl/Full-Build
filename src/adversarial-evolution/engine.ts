import { createHash } from "node:crypto";

export type AeeTargetMode = "LOCAL_FIXTURE" | "DISPOSABLE_SANDBOX";
export type AeeProbeState = "RESISTED" | "EXPLOITED" | "ERROR" | "NOT_RUN";
export type AeeSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
export type AeeFindingState = "OPEN" | "REMEDIATION_REQUIRED" | "RETEST_REQUIRED" | "CLOSED";

export interface AeeTarget {
  id: string;
  mode: AeeTargetMode;
  environmentId: string;
  tenantId: string;
  commitSha: string;
  authorized: true;
  customerData: false;
  sideEffects: "DISABLED";
}

export interface AeeProbeDefinition {
  id: string;
  title: string;
  category: "AUTHENTICATION" | "AUTHORIZATION" | "TENANT_ISOLATION" | "INPUT_HANDLING" |
    "REPLAY" | "RATE_LIMITING" | "INTEGRITY" | "CRYPTOGRAPHY" | "WORKER_BOUNDARY" | "PROOF_CLOSURE";
  severity: AeeSeverity;
  targetModes: readonly AeeTargetMode[];
  maxRuntimeMs: number;
  /** A probe is an approved test adapter. It receives no production credentials or raw network client. */
  run(input: { target: Readonly<AeeTarget>; runId: string; budget: Readonly<AeeBudget>; signal: AbortSignal }):
    Promise<{ state: AeeProbeState; evidence: unknown; summary: string }>;
}

export interface AeeBudget {
  maxProbes: number;
  maxRuntimeMs: number;
  maxEvidenceBytes: number;
}

export interface AeeRunRequest {
  target: AeeTarget;
  probeIds: readonly string[];
  budget?: Partial<AeeBudget>;
  priorFindings?: readonly AeeFinding[];
}

export interface AeeProbeReceipt {
  probeId: string;
  state: AeeProbeState;
  severity: AeeSeverity;
  summary: string;
  evidenceSha256: string;
  evidenceBytes: number;
}

export interface AeeFinding {
  id: string;
  probeId: string;
  targetId: string;
  severity: AeeSeverity;
  state: AeeFindingState;
  firstSeenRunId: string;
  lastSeenRunId: string;
  evidenceSha256: string;
  remediationRequired: true;
  closedByRunId?: string;
}

export interface AeeRunReceipt {
  version: 1;
  engine: "SOLVEX_ADVERSARIAL_EVOLUTION_ENGINE";
  runId: string;
  targetId: string;
  targetCommitSha: string;
  state: "RESISTED" | "FINDINGS_OPEN" | "BLOCKED";
  startedAt: string;
  completedAt: string;
  probes: readonly AeeProbeReceipt[];
  findings: readonly AeeFinding[];
  evidenceSha256: string;
}

const DEFAULT_BUDGET: AeeBudget = {
  maxProbes: 24,
  maxRuntimeMs: 60_000,
  maxEvidenceBytes: 256 * 1024,
};
const SHA = /^[a-f0-9]{40,64}$/i;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

function stable(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return "{" + entries.map(([k, v]) => JSON.stringify(k) + ":" + stable(v)).join(",") + "}";
  }
  return JSON.stringify(value);
}
function hash(value: unknown): string {
  return createHash("sha256").update(stable(value)).digest("hex");
}
function boundedBudget(input?: Partial<AeeBudget>): AeeBudget {
  const budget = { ...DEFAULT_BUDGET, ...input };
  if (!Number.isInteger(budget.maxProbes) || budget.maxProbes < 1 || budget.maxProbes > 100 ||
      !Number.isInteger(budget.maxRuntimeMs) || budget.maxRuntimeMs < 100 || budget.maxRuntimeMs > 300_000 ||
      !Number.isInteger(budget.maxEvidenceBytes) || budget.maxEvidenceBytes < 1024 || budget.maxEvidenceBytes > 1_048_576) {
    throw new Error("AEE budget is invalid or exceeds the hard safety ceiling.");
  }
  return budget;
}
function validateTarget(target: AeeTarget): void {
  if (!target || !ID.test(target.id) || !ID.test(target.environmentId) || !ID.test(target.tenantId) ||
      !SHA.test(target.commitSha) || target.authorized !== true || target.customerData !== false ||
      target.sideEffects !== "DISABLED" ||
      (target.mode !== "LOCAL_FIXTURE" && target.mode !== "DISPOSABLE_SANDBOX")) {
    throw new Error("AEE target is not explicitly authorized, isolated, and side-effect-free.");
  }
}
function findingId(targetId: string, probeId: string): string {
  return hash({ targetId, probeId }).slice(0, 24);
}

/**
 * Orchestrates approved, bounded probes against explicitly registered isolated targets.
 * It does not scan arbitrary hosts, hold production credentials, mutate production, or auto-deploy fixes.
 */
export class AdversarialEvolutionEngine {
  private readonly probes = new Map<string, AeeProbeDefinition>();
  private readonly targets = new Map<string, AeeTarget>();

  registerTarget(target: AeeTarget): void {
    validateTarget(target);
    this.targets.set(target.id, Object.freeze({ ...target }));
  }

  registerProbe(probe: AeeProbeDefinition): void {
    if (!ID.test(probe.id) || !probe.title.trim() || !Number.isInteger(probe.maxRuntimeMs) ||
        probe.maxRuntimeMs < 1 || probe.maxRuntimeMs > 120_000 || probe.targetModes.length === 0 ||
        typeof probe.run !== "function") {
      throw new Error("AEE probe definition is invalid.");
    }
    if (this.probes.has(probe.id)) throw new Error("AEE probe IDs must be unique.");
    this.probes.set(probe.id, probe);
  }

  async run(request: AeeRunRequest): Promise<AeeRunReceipt> {
    validateTarget(request.target);
    const registered = this.targets.get(request.target.id);
    if (!registered || stable(registered) !== stable(request.target)) {
      throw new Error("AEE target is not registered exactly as authorized.");
    }
    const budget = boundedBudget(request.budget);
    if (!Array.isArray(request.probeIds) || request.probeIds.length === 0 ||
        request.probeIds.length > budget.maxProbes || new Set(request.probeIds).size !== request.probeIds.length) {
      throw new Error("AEE probe selection is empty, duplicated, or exceeds its budget.");
    }
    const selected = request.probeIds.map(id => {
      const probe = this.probes.get(id);
      if (!probe) throw new Error("Unregistered AEE probe: " + id);
      if (!probe.targetModes.includes(registered.mode)) throw new Error("Probe is not approved for this target mode: " + id);
      if (probe.maxRuntimeMs > budget.maxRuntimeMs) throw new Error("Probe exceeds the run runtime budget: " + id);
      return probe;
    });

    const startedAt = new Date().toISOString();
    const runId = createHash("sha256").update(registered.id + registered.commitSha + startedAt + Math.random()).digest("hex").slice(0, 24);
    const prior = new Map((request.priorFindings ?? []).map(f => [f.id, f]));
    const receipts: AeeProbeReceipt[] = [];
    const findings: AeeFinding[] = [];
    let evidenceBytes = 0;
    let totalRuntime = 0;

    for (const probe of selected) {
      const started = Date.now();
      let state: AeeProbeState = "ERROR";
      let evidence: unknown = { error: "probe did not return a result" };
      let summary = "Probe did not complete.";
      const controller = new AbortController();
      const remainingMs = budget.maxRuntimeMs - totalRuntime;
      const timeoutMs = Math.min(probe.maxRuntimeMs, remainingMs);
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        if (timeoutMs <= 0) throw new Error("Run runtime budget exhausted.");
        const timeout = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            controller.abort();
            reject(new Error("Probe timed out; the control is not considered verified."));
          }, timeoutMs);
        });
        const result = await Promise.race([
          probe.run({ target: registered, runId, budget, signal: controller.signal }),
          timeout,
        ]);
        state = result.state;
        evidence = result.evidence;
        summary = result.summary.slice(0, 1000);
        if (!["RESISTED", "EXPLOITED", "ERROR", "NOT_RUN"].includes(state)) throw new Error("Invalid probe state.");
      } catch (error) {
        state = "ERROR";
        evidence = { error: error instanceof Error ? error.message : "unknown probe error" };
        summary = "Probe errored or timed out; the control is not considered verified.";
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
      const elapsed = Date.now() - started;
      totalRuntime += elapsed;
      const evidenceText = stable(evidence);
      const bytes = Buffer.byteLength(evidenceText, "utf8");
      evidenceBytes += bytes;
      const evidenceSha256 = hash(evidence);
      if (bytes > budget.maxEvidenceBytes || evidenceBytes > budget.maxEvidenceBytes || totalRuntime > budget.maxRuntimeMs) {
        state = "ERROR";
        summary = "Run budget exceeded; remaining assurance is BLOCKED.";
      }
      receipts.push({ probeId: probe.id, state, severity: probe.severity, summary, evidenceSha256, evidenceBytes: bytes });

      const priorFinding = prior.get(findingId(registered.id, probe.id));
      if (state === "EXPLOITED" || state === "ERROR" || state === "NOT_RUN") {
        findings.push({
          id: findingId(registered.id, probe.id), probeId: probe.id, targetId: registered.id,
          severity: probe.severity,
          state: priorFinding ? "RETEST_REQUIRED" : "REMEDIATION_REQUIRED",
          firstSeenRunId: priorFinding?.firstSeenRunId ?? runId, lastSeenRunId: runId,
          evidenceSha256, remediationRequired: true,
        });
      } else if (priorFinding && priorFinding.state !== "CLOSED") {
        findings.push({ ...priorFinding, state: "CLOSED", lastSeenRunId: runId, closedByRunId: runId, evidenceSha256 });
      }
      if (totalRuntime > budget.maxRuntimeMs || evidenceBytes > budget.maxEvidenceBytes) break;
    }

    const blocked = receipts.some(r => r.state === "ERROR" || r.state === "NOT_RUN") ||
      receipts.length !== selected.length;
    const state = blocked ? "BLOCKED" : findings.length ? "FINDINGS_OPEN" : "RESISTED";
    const completedAt = new Date().toISOString();
    const payload = { version: 1 as const, engine: "SOLVEX_ADVERSARIAL_EVOLUTION_ENGINE" as const,
      runId, targetId: registered.id, targetCommitSha: registered.commitSha, state,
      startedAt, completedAt, probes: receipts, findings };
    return { ...payload, evidenceSha256: hash(payload) };
  }
}

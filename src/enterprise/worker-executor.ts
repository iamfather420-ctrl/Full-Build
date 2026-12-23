import { createHash } from "node:crypto";
import { ENTERPRISE_PIPELINE_STAGES, validateEnterpriseStageReceipt, type EnterpriseStageReceipt } from "./solution-jobs";

export interface EnterpriseStageImplementation {
  /** Immutable implementation identity, not a friendly mutable tag. */
  imageDigest: string;
  implementationId: string;
  implementationVersion: string;
  execute(input: {
    stageNumber: number;
    stageName: string;
    source: Uint8Array;
    sourceSha256: string;
    signal: AbortSignal;
  }): Promise<unknown>;
}

export interface EnterpriseWorkerExecutionPolicy {
  maxSourceBytes: number;
  maxStageDurationMs: number;
  now?: () => number;
}

export interface EnterpriseWorkerExecutionResult {
  state: "REVIEW_REQUIRED" | "BLOCKED" | "FAILED";
  sourceSha256: string;
  receipts: EnterpriseStageReceipt[];
  completedStages: number;
  reason?: string;
}

const SHA256 = /^[a-f0-9]{64}$/;
const IMAGE_DIGEST = /^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

function blockedReceipt(stageNumber: number, sourceSha256: string, reason: string): EnterpriseStageReceipt {
  return {
    stageNumber, status: "BLOCKED", durationMs: 0, sourceSha256,
    customerEvidence: { execution: "BLOCKED" }, reason: reason.slice(0, 1200),
  };
}

/**
 * Executes only explicitly registered, digest-pinned stage implementations.
 * This module has no database, marketplace, deployment, signing-key, or network
 * adapter. The caller must run it in an isolated worker process/container with
 * no production credentials and persist receipts through the trusted control
 * plane. Missing implementations and any execution ambiguity fail closed.
 */
export async function executeEnterprisePipeline(input: {
  source: Uint8Array;
  implementations: ReadonlyMap<number, EnterpriseStageImplementation>;
  policy?: Partial<EnterpriseWorkerExecutionPolicy>;
}): Promise<EnterpriseWorkerExecutionResult> {
  const policy: EnterpriseWorkerExecutionPolicy = {
    maxSourceBytes: input.policy?.maxSourceBytes ?? 20 * 1024 * 1024,
    maxStageDurationMs: input.policy?.maxStageDurationMs ?? 5 * 60 * 1000,
    now: input.policy?.now ?? Date.now,
  };
  if (!Number.isSafeInteger(policy.maxSourceBytes) || policy.maxSourceBytes < 1 ||
      policy.maxSourceBytes > 20 * 1024 * 1024 ||
      !Number.isSafeInteger(policy.maxStageDurationMs) || policy.maxStageDurationMs < 1 ||
      policy.maxStageDurationMs > 15 * 60 * 1000) {
    throw new TypeError("Worker execution limits are invalid.");
  }
  const source = Buffer.from(input.source);
  const sourceSha256 = createHash("sha256").update(source).digest("hex");
  if (source.length < 1 || source.length > policy.maxSourceBytes) {
    return { state: "BLOCKED", sourceSha256, receipts: [], completedStages: 0, reason: "Source artifact is empty or exceeds the configured limit." };
  }
  if (!(input.implementations instanceof Map) || input.implementations.size !== 21) {
    return { state: "BLOCKED", sourceSha256, receipts: [], completedStages: 0, reason: "All 21 independently implemented stages must be registered; partial pipelines cannot execute." };
  }
  for (let stage = 1; stage <= 21; stage++) {
    const implementation = input.implementations.get(stage);
    if (!implementation || !IMAGE_DIGEST.test(implementation.imageDigest) ||
        !ID.test(implementation.implementationId) || !ID.test(implementation.implementationVersion) ||
        typeof implementation.execute !== "function") {
      return { state: "BLOCKED", sourceSha256, receipts: [], completedStages: 0, reason: `Stage ${stage} lacks a valid digest-pinned implementation.` };
    }
  }

  const receipts: EnterpriseStageReceipt[] = [];
  for (let stage = 1; stage <= 21; stage++) {
    const implementation = input.implementations.get(stage)!;
    const started = policy.now!();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort(new Error("Stage execution deadline exceeded."));
          reject(new Error("Stage execution deadline exceeded."));
        }, policy.maxStageDurationMs);
      });
      const execution = implementation.execute({
        stageNumber: stage,
        stageName: ENTERPRISE_PIPELINE_STAGES[stage - 1],
        source: Uint8Array.from(source),
        sourceSha256,
        signal: controller.signal,
      });
      const raw = await Promise.race([execution, timeout]);
      const receipt = validateEnterpriseStageReceipt(raw);
      if (receipt.stageNumber !== stage || receipt.sourceSha256 !== sourceSha256) {
        throw new Error("Stage receipt identity or source digest does not match the active execution.");
      }
      const elapsed = Math.max(0, Math.floor(policy.now!() - started));
      if (receipt.durationMs > policy.maxStageDurationMs || elapsed > policy.maxStageDurationMs) {
        throw new Error("Stage execution exceeded its time budget.");
      }
      const boundReceipt = { ...receipt, durationMs: elapsed };
      receipts.push(boundReceipt);
      if (receipt.status !== "PASSED") {
        return {
          state: receipt.status === "FAILED" ? "FAILED" : "BLOCKED",
          sourceSha256, receipts, completedStages: receipts.length,
          reason: receipt.reason ?? `Stage ${stage} did not pass.`,
        };
      }
    } catch (error) {
      controller.abort();
      const reason = error instanceof Error ? error.message : "Stage execution failed with an unknown error.";
      const receipt = blockedReceipt(stage, sourceSha256, reason);
      receipts.push(receipt);
      return {
        state: "BLOCKED", sourceSha256, receipts, completedStages: receipts.length,
        reason: `Stage ${stage} execution was not verified: ${reason}`,
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return { state: "REVIEW_REQUIRED", sourceSha256, receipts, completedStages: 21 };
}

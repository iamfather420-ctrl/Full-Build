import { createHash } from "node:crypto";
import path from "node:path";
import { FileLearningBubbleStore } from "./FileLearningBubbleStore";
import { LearningBubbleRegistry, type LearningBubble, type LearningBubbleInput } from "./LearningBubbleRegistry";
import { DaisyActivationGate } from "./DaisyActivationGate";
import { DaisyReasoningKernel } from "./DaisyReasoningKernel";

type RuntimeTetherEvent = { event_id: string; from: string; to: string; relation: string };
type RuntimeNetwork = {
  model?: string;
  status?: string;
  corpus?: { considered?: number; activated?: number; composition?: { dfrl?: number; dh?: number } };
  paradox_activations?: Array<{ id: string; status: string }>;
  node_activations?: Array<{ id: string }>;
  tether_bubble?: { event_links?: number; topology?: string; events?: RuntimeTetherEvent[] };
  hypothesis_analysis?: { conflictDetected?: boolean; hypotheses?: Array<{ id: string }> } | null;
};
type ExecutionReceipt = {
  status: string;
  executedNodeIds?: string[];
  tracks?: Array<{ paradoxCode: string; pathExecutionTrace?: Array<{ eventId: string; evidenceSha256: string; status: string }> }>;
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Captures the actual Paradox Eater -> Tether Bubble -> solution run.
 * This records an unreviewed learning candidate only. It never authorizes
 * training, changes paradox/node registries, or upgrades verification state.
 */
export function captureLearningBubbleFromParadoxRun(input: {
  tenantId: string;
  problemId: string;
  problem: { title: string; description: string; category: string };
  inputSha256: string;
  solution: Record<string, unknown>;
  solutionSha256: string;
  tetherNetwork: RuntimeNetwork;
  paradoxExecution: ExecutionReceipt;
  sandboxVerification: { accepted?: boolean };
}, storageDirectory = process.env.DAISY_LEARNING_BUBBLE_DIR): {
  status: "PERSISTED_WITHHELD" | "BLOCKED";
  action: "CREATED" | "REVISED" | "UNCHANGED" | "BLOCKED";
  version: number | null;
  persisted: boolean;
  bubbleId: string | null;
  trainingEligibility: "INELIGIBLE";
  paradoxCount: number;
  nodeCount: number;
  activatedNodeCount?: number;
  tetherEventCount: number;
  daisyReasoningStatus?: "BLOCKED" | "VERIFICATION_PENDING";
  daisyReasoningReason?: string;
  reason?: string;
} {
  if (!storageDirectory?.trim() || !path.isAbsolute(storageDirectory)) {
    return {
      status: "BLOCKED", action: "BLOCKED", version: null, persisted: false, bubbleId: null, trainingEligibility: "INELIGIBLE",
      paradoxCount: 0, nodeCount: 0, tetherEventCount: 0,
      reason: "DAISY_LEARNING_BUBBLE_DIR must be configured as an absolute persistent-storage path.",
    };
  }
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(input.tenantId) ||
      !/^PRB-[a-f0-9]{24}$/.test(input.problemId) ||
      !/^[a-f0-9]{64}$/i.test(input.inputSha256) ||
      !/^[a-f0-9]{64}$/i.test(input.solutionSha256)) {
    return {
      status: "BLOCKED", action: "BLOCKED", version: null, persisted: false, bubbleId: null, trainingEligibility: "INELIGIBLE",
      paradoxCount: 0, nodeCount: 0, tetherEventCount: 0, reason: "Learning Bubble source identity or digest is invalid.",
    };
  }

  const paradoxIds = [...new Set((input.tetherNetwork.paradox_activations ?? [])
    .filter((item) => item.status === "ACTIVATED").map((item) => item.id))].sort();
  const daisyActivation = DaisyActivationGate.read();
  let daisyReasoning: {
    status: "BLOCKED" | "VERIFICATION_PENDING";
    candidate: ReturnType<DaisyReasoningKernel["proposeCompositeCandidate"]> | null;
    reason?: string;
  };
  if (!DaisyActivationGate.isActive()) {
    daisyReasoning = {
      status: "BLOCKED",
      candidate: null,
      reason: daisyActivation?.reason ?? "No fresh, source-matched, signed Daisy activation record is ACTIVE.",
    };
  } else {
    try {
      const candidate = new DaisyReasoningKernel().proposeCompositeCandidate(
        input.problemId,
        [
          ...paradoxIds.map((id) => ({ id, kind: "PARADOX" as const, verified: false, provenance: "PROBLEM_CONDITIONED_PARADOX_EATER_ACTIVATION" })),
          { id: `solution:${input.problemId}`, kind: "SOLUTION" as const, verified: false, provenance: input.solutionSha256 },
          ...((input.tetherNetwork.tether_bubble?.events ?? []).map((event) => ({
            id: event.event_id, kind: "TETHER" as const, verified: false, provenance: "RUNTIME_DERIVED_TETHER_BUBBLE_EVENT",
          }))),
        ],
        (input.tetherNetwork.tether_bubble?.events ?? []).map((event) => ({
          from: event.from, to: event.to, relation: event.relation,
        })),
        "Candidate composition from actual Paradox Eater activations, runtime Tether Bubble events, and the generated solution. Every component remains unverified and requires fresh independent verification.",
      );
      daisyReasoning = { status: "VERIFICATION_PENDING", candidate };
    } catch (error) {
      daisyReasoning = {
        status: "BLOCKED",
        candidate: null,
        reason: error instanceof Error ? error.message : "Daisy reasoning candidate composition failed closed.",
      };
    }
  }
  const activatedNodeIds = [...new Set((input.tetherNetwork.node_activations ?? [])
    .map((item) => item.id).filter((id) => /^DN-\d{2}$/.test(id)))].sort();
  const executedNodeIds = [...new Set((input.paradoxExecution.executedNodeIds ?? [])
    .filter((id) => /^DN-\d{2}$/.test(id)))].sort();
  const events = [...(input.tetherNetwork.tether_bubble?.events ?? [])]
    .filter((event) => event.event_id && event.from && /^DN-\d{2}$/.test(event.to) && event.relation)
    .sort((a, b) => a.event_id.localeCompare(b.event_id));
  const tetherIds = [...new Set(events.map((event) => event.event_id))].sort();
  const tenantPartition = sha256(input.tenantId);
  const content = JSON.stringify({
    schemaVersion: "DAISY_LEARNING_BUBBLE_CAPTURE_V1",
    tenantPartition,
    problem: { problemId: input.problemId, ...input.problem, inputSha256: input.inputSha256 },
    paradoxCorpus: input.tetherNetwork.corpus ?? null,
    activatedParadoxIds: paradoxIds,
    activatedNodeIds,
    executedNodeIds,
    tetherTopology: input.tetherNetwork.tether_bubble?.topology ?? "UNSPECIFIED",
    tetherEvents: events,
    paradoxExecution: input.paradoxExecution,
    daisyReasoning,
    solution: input.solution,
    solutionSha256: input.solutionSha256,
    sandboxVerification: input.sandboxVerification,
    semantics: "CAPTURED_CANDIDATE_ONLY; ROUTING_AND_SANDBOX_RESULTS_ARE_NOT_INDEPENDENT_PROOF",
  });
  const contentSha256 = sha256(content);
  const evidenceRefs = [...new Set([
    input.inputSha256,
    input.solutionSha256,
    ...tetherIds.map((id) => `tether-event:${id}`),
    ...(input.paradoxExecution.tracks ?? []).flatMap((track) =>
      (track.pathExecutionTrace ?? []).map((event) => `execution-evidence:${event.evidenceSha256}`)),
  ])].sort();
  const contradictionRefs = input.tetherNetwork.hypothesis_analysis?.conflictDetected
    ? (input.tetherNetwork.hypothesis_analysis.hypotheses ?? []).map((item) => item.id).sort()
    : [];

  try {
    const tenantDirectory = path.join(storageDirectory, tenantPartition);
    const registry = new LearningBubbleRegistry(new FileLearningBubbleStore(tenantDirectory));
    const bubbleInput: LearningBubbleInput = {
      content,
      source: {
        source_id: input.problemId,
        source_type: "DAISY_PARADOX_EATER_TETHER_RUN",
        uri: `daisy://problem/${input.problemId}`,
        captured_at: new Date().toISOString(),
        source_sha256: input.inputSha256,
        captured_content_sha256: contentSha256,
      },
      evidence_refs: evidenceRefs,
      verification: "UNREVIEWED",
      license_status: "UNKNOWN",
      paradox_ids: paradoxIds,
      node_ids: executedNodeIds,
      tether_ids: tetherIds,
      contradiction_refs: contradictionRefs,
      context: {
        model: input.tetherNetwork.model ?? "UNKNOWN",
        routingStatus: input.tetherNetwork.status ?? "UNKNOWN",
        executionStatus: input.paradoxExecution.status,
        sandboxAccepted: input.sandboxVerification.accepted === true,
        evidenceSemantics: "REFERENCE_ONLY_NOT_PROOF",
      },
    };
    const existing = registry.list().find((candidate) => candidate.source.source_id === input.problemId);
    let bubble: LearningBubble;
    let action: "CREATED" | "REVISED" | "UNCHANGED";
    if (!existing) {
      bubble = registry.create(bubbleInput);
      action = "CREATED";
    } else if (existing.content_sha256 === contentSha256
      && JSON.stringify(existing.evidence_refs) === JSON.stringify(evidenceRefs)) {
      bubble = existing;
      action = "UNCHANGED";
    } else {
      bubble = registry.revise(existing.bubble_id, bubbleInput);
      action = "REVISED";
    }
    return {
      status: "PERSISTED_WITHHELD",
      action,
      version: bubble.version,
      persisted: true,
      bubbleId: bubble.bubble_id,
      trainingEligibility: "INELIGIBLE",
      paradoxCount: paradoxIds.length,
      nodeCount: executedNodeIds.length,
      activatedNodeCount: activatedNodeIds.length,
      tetherEventCount: tetherIds.length,
      daisyReasoningStatus: daisyReasoning.status,
      ...(daisyReasoning.reason ? { daisyReasoningReason: daisyReasoning.reason } : {}),
    };
  } catch (error) {
    return {
      status: "BLOCKED", action: "BLOCKED", version: null, persisted: false, bubbleId: null, trainingEligibility: "INELIGIBLE",
      paradoxCount: paradoxIds.length, nodeCount: executedNodeIds.length, activatedNodeCount: activatedNodeIds.length, tetherEventCount: tetherIds.length,
      daisyReasoningStatus: daisyReasoning.status,
      ...(daisyReasoning.reason ? { daisyReasoningReason: daisyReasoning.reason } : {}),
      reason: error instanceof Error ? error.message : "Learning Bubble persistence failed.",
    };
  }
}

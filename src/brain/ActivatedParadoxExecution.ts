import { createHash } from "node:crypto";
import type { TetherEdge } from "./DaisyReasoningKernel";
import { runTetherSession, type NodeActivationResult } from "./TetherSession";

export interface SourceBackedTetherEvent extends TetherEdge {
  event_id: string;
}

export interface ActivatedParadoxExecutionReceipt {
  contract: "SOLVEX_SOURCE_BACKED_PARADOX_EXECUTION_V1";
  status: "PARADOX_EXECUTION_COMPLETE" | "PARADOX_EXECUTION_FAILED";
  tenantId: string;
  activatedParadoxIds: string[];
  executedParadoxIds: string[];
  failedParadoxIds: string[];
  executedNodeIds: string[];
  failedNodeIds: string[];
  executorCallCount: number;
  tracks: Array<{
    paradoxCode: string;
    disposition: "EXECUTED" | "FAILED";
    sourceEventIds: string[];
    executedNodeIds: string[];
    failedNodeIds: string[];
    pathExecutionTrace: Array<{
      eventId: string;
      from: string;
      to: string;
      status: string;
      evidenceSha256: string;
      executionDisposition?: "EXECUTED";
    }>;
  }>;
  verification: "NOT_VERIFIED";
  releaseAuthorization: "BLOCKED";
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Customer-originated problem intake may invoke only this audited deterministic,
 * in-memory node. All other nodes are denied before the unrestricted executor
 * callback can be reached. Expand only after a complete side-effect review.
 */
const CUSTOMER_INTAKE_NODE_ALLOWLIST = ["DN-48"] as const;

/**
 * Executes only router-emitted Tether Bubble events. It never fabricates a
 * DN-20 edge or derives a node mapping from a paradox name.
 */
export async function runSourceBackedParadoxExecutions(input: {
  tenantId: string;
  activations: ReadonlyArray<{ paradoxCode: string; events: readonly SourceBackedTetherEvent[] }>;
  execute: (nodeId: string) => Promise<NodeActivationResult & { executed?: boolean; evidence?: unknown }>;
}): Promise<ActivatedParadoxExecutionReceipt> {
  const activations = [...input.activations]
    .map((item) => ({
      paradoxCode: item.paradoxCode,
      events: [...item.events]
        .filter((event) =>
          event.from === item.paradoxCode &&
          /^DN-\d{2}$/.test(event.to) &&
          typeof event.event_id === "string" && event.event_id.length > 0 &&
          typeof event.relation === "string" && event.relation.length > 0
        )
        .sort((a, b) => a.event_id.localeCompare(b.event_id)),
    }))
    .sort((a, b) => a.paradoxCode.localeCompare(b.paradoxCode));

  const tracks: ActivatedParadoxExecutionReceipt["tracks"] = [];
  let executorCallCount = 0;

  for (const activation of activations) {
    const pathExecutionTrace: ActivatedParadoxExecutionReceipt["tracks"][number]["pathExecutionTrace"] = [];
    const executedNodeIds: string[] = [];
    const failedNodeIds: string[] = [];

    for (const event of activation.events) {
      // The paradox-to-node event is emitted by the router, not a DN graph edge.
      // TetherSession executes the event's DN target as a one-node activation;
      // it must not try to execute the paradox identifier as though it were a DN.
      const session = await runTetherSession({
        edges: [],
        start: event.to,
        goal: event.to,
        maxActivations: 4,
        execute: async (nodeId) => {
          executorCallCount += 1;
          if (!CUSTOMER_INTAKE_NODE_ALLOWLIST.includes(nodeId as (typeof CUSTOMER_INTAKE_NODE_ALLOWLIST)[number])) {
            return {
              node_id: nodeId,
              status: "FAIL",
              executed: false,
              evidence: {
                execution_policy: "CUSTOMER_INTAKE_SIDE_EFFECT_FREE_ALLOWLIST_V1",
                disposition: "DENIED_BEFORE_EXECUTOR",
                reason: "Node is not approved for customer-originated side-effect-free execution.",
              },
            };
          }
          try {
            const result = await input.execute(nodeId);
            if (result.executed === false) return { ...result, status: "FAIL" };
            return result;
          } catch (error) {
            return {
              node_id: nodeId,
              status: "FAIL",
              executed: false,
              evidence: { error: error instanceof Error ? error.message : "node executor failed" },
            };
          }
        },
      });
      const goal = session.activations.find((item) => item.nodeId === event.to);
      const executed = session.reachedGoal && goal?.status === "SUCCESS";
      pathExecutionTrace.push({
        eventId: event.event_id,
        from: event.from,
        to: event.to,
        status: executed ? "SUCCESS" : goal?.status ?? "NO_GOAL_ACTIVATION",
        evidenceSha256: goal?.evidenceSha256 ?? sha256(JSON.stringify({ eventId: event.event_id, isolated: session.isolated })),
        executionDisposition: session.reachedGoal ? "EXECUTED" : undefined,
      });
      if (executed) executedNodeIds.push(event.to);
      else failedNodeIds.push(event.to);
    }

    const complete = activation.events.length > 0 && failedNodeIds.length === 0 && executedNodeIds.length === activation.events.length;
    tracks.push({
      paradoxCode: activation.paradoxCode,
      disposition: complete ? "EXECUTED" : "FAILED",
      sourceEventIds: activation.events.map((event) => event.event_id),
      executedNodeIds: [...new Set(executedNodeIds)].sort(),
      failedNodeIds: [...new Set(failedNodeIds)].sort(),
      pathExecutionTrace,
    });
  }

  const activatedParadoxIds = activations.map((item) => item.paradoxCode);
  const executedParadoxIds = tracks.filter((track) => track.disposition === "EXECUTED").map((track) => track.paradoxCode);
  const failedParadoxIds = tracks.filter((track) => track.disposition === "FAILED").map((track) => track.paradoxCode);
  const executedNodeIds = [...new Set(tracks.flatMap((track) => track.executedNodeIds))].sort();
  const failedNodeIds = [...new Set(tracks.flatMap((track) => track.failedNodeIds))].sort();
  const complete = activatedParadoxIds.length > 0 &&
    executedParadoxIds.length === activatedParadoxIds.length &&
    failedNodeIds.length === 0 &&
    executedNodeIds.length > 0;

  return {
    contract: "SOLVEX_SOURCE_BACKED_PARADOX_EXECUTION_V1",
    status: complete ? "PARADOX_EXECUTION_COMPLETE" : "PARADOX_EXECUTION_FAILED",
    tenantId: input.tenantId,
    activatedParadoxIds,
    executedParadoxIds,
    failedParadoxIds: complete ? [] : [...new Set([
      ...failedParadoxIds,
      ...activatedParadoxIds.filter((id) => !executedParadoxIds.includes(id)),
    ])].sort(),
    executedNodeIds,
    failedNodeIds,
    executorCallCount,
    tracks,
    verification: "NOT_VERIFIED",
    releaseAuthorization: "BLOCKED",
  };
}

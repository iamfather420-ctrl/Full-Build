import { createHash } from "node:crypto";
import { NodeRegistry, type NodeEntity } from "../nodes/NodeRegistry";
import type { NodeActivationResult } from "./TetherSession";
import { runTetherSession } from "./TetherSession";
import { EXECUTABLE_PARADOXES, paradoxSolverEdges } from "./ParadoxPathway";

/**
 * Problem-conditioned execution of the six declared DN-20 catalog pathways.
 *
 * Activation is not execution. This module calls the existing TetherSession
 * and a caller-supplied executor. The sixth edge reuses the existing DN-25
 * Burali-Forti handler; it does not invent a new node, a 120-synapse manifest,
 * a signature, or a verification verdict.
 */

export type TrackDisposition = "NOT_SELECTED" | "SELECTED" | "EXECUTED" | "FAILED" | "EXTERNAL_PROVIDER_REQUIRED";

export interface CatalogTrackNodeRecord {
  nodeId: string;
  disposition: TrackDisposition;
  executorStatus: string | null;
  executed: boolean;
  replayed: boolean;
  inputSha256: string | null;
  outputSha256: string | null;
  evidenceSha256: string | null;
}

export interface CatalogTrackResult {
  paradoxCode: string;
  theorem: string;
  edge: { from: "DN-20"; to: string; relation: string };
  disposition: TrackDisposition;
  reachedGoal: boolean;
  isolated: string[];
  nodes: CatalogTrackNodeRecord[];
}

export interface CatalogExecutionReceipt {
  contract: "SOLVEX_CATALOG_TRACK_EXECUTION_V1";
  status: "NO_CATALOG_TRACK_SELECTED" | "TRACKS_EXECUTED" | "TRACKS_EXECUTED_WITH_ISOLATED_FAILURES";
  tenantId: string;
  selectedParadoxIds: string[];
  notSelectedParadoxIds: string[];
  executedNodeIds: string[];
  failedNodeIds: string[];
  executorCallCount: number;
  tracks: CatalogTrackResult[];
  sixthPathway: {
    status: "ADMITTED";
    observedNode: "DN-23";
    observedContract: "DH-P-006";
    reason: string;
  };
  contradictions: string[];
  releaseAuthorization: "BLOCKED";
  verification: "NOT_VERIFIED";
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function dispositionFor(status: string): TrackDisposition {
  if (status === "SUCCESS") return "EXECUTED";
  if (status === "PROVIDER_REQUIRED") return "EXTERNAL_PROVIDER_REQUIRED";
  return "FAILED";
}

export function catalogTrackSelection(activatedParadoxIds: readonly string[]): Array<{ paradoxCode: string; theorem: string; nodeId: string; disposition: "SELECTED" | "NOT_SELECTED" }> {
  const selected = new Set(activatedParadoxIds);
  return EXECUTABLE_PARADOXES.map((item) => ({
    paradoxCode: item.paradoxCode,
    theorem: item.theorem,
    nodeId: item.nodeId,
    disposition: selected.has(item.paradoxCode) ? "SELECTED" : "NOT_SELECTED",
  }));
}

export function catalogTopologyManifest(): {
  contract: "SOLVEX_CATALOG_TOPOLOGY_V1";
  nodeCount: 54;
  contractCount: 120;
  declaredExecutableEdgeCount: number;
  synapseCountAssumed: false;
  nodes: Array<{
    nodeId: string;
    name: string;
    category: string;
    executionMode: string;
    registryStatus: string;
    incoming: string[];
    outgoing: string[];
    executor: "DaisySubsystemExecutors.executeNode";
    verification: "NOT_VERIFIED_BY_MANIFEST";
  }>;
  edges: Array<{ from: string; to: string; relation: string }>;
  sixthPathway: CatalogExecutionReceipt["sixthPathway"];
} {
  const edges = paradoxSolverEdges();
  const nodes = NodeRegistry.getInstance().getAllNodes();
  if (nodes.length !== 54) throw new Error(`CATALOG_TOPOLOGY_BLOCKED: expected 54 nodes, found ${nodes.length}`);
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge.from]);
  }
  return {
    contract: "SOLVEX_CATALOG_TOPOLOGY_V1",
    nodeCount: 54,
    contractCount: 120,
    declaredExecutableEdgeCount: edges.length,
    synapseCountAssumed: false,
    nodes: nodes.map((node: NodeEntity) => ({
      nodeId: node.node_id,
      name: node.name,
      category: node.category,
      executionMode: node.execution_mode,
      registryStatus: node.status,
      incoming: incoming.get(node.node_id) ?? [],
      outgoing: outgoing.get(node.node_id) ?? [],
      executor: "DaisySubsystemExecutors.executeNode" as const,
      verification: "NOT_VERIFIED_BY_MANIFEST" as const,
    })),
    edges: edges.map((edge) => ({ from: edge.from, to: edge.to, relation: edge.relation })),
    sixthPathway: sixthPathway(),
  };
}

function sixthPathway(): CatalogExecutionReceipt["sixthPathway"] {
  return {
    status: "ADMITTED",
    observedNode: "DN-23",
    observedContract: "DH-P-006",
    reason: "DN-23 verifies the authoritative contracts DH-P-005 (Grelling-Nelson) and DH-P-006 (Curry). In the public registry those same ids are Curry and Burali-Forti, so DH-P-006 is not one paradox. Admission does not imply selection, execution, factual verification, or release authorization.",
  };
}

export async function runSelectedParadoxTracks(input: {
  tenantId: string;
  activatedParadoxIds: readonly string[];
  execute: (nodeId: string) => Promise<NodeActivationResult & { executed?: boolean; evidence?: unknown }>;
}): Promise<CatalogExecutionReceipt> {
  const selection = catalogTrackSelection(input.activatedParadoxIds);
  const selected = selection.filter((item) => item.disposition === "SELECTED");
  const notSelected = selection.filter((item) => item.disposition === "NOT_SELECTED");
  const cache = new Map<string, NodeActivationResult & { executed?: boolean; evidence?: unknown }>();
  let executorCallCount = 0;
  const tracks: CatalogTrackResult[] = notSelected.map((item) => ({
    paradoxCode: item.paradoxCode,
    theorem: item.theorem,
    edge: { from: "DN-20", to: item.nodeId, relation: item.paradoxCode },
    disposition: "NOT_SELECTED",
    reachedGoal: false,
    isolated: [],
    nodes: [],
  }));

  for (const item of selected) {
    const replayedNodes = new Set<string>();
    const session = await runTetherSession({
      edges: [{ from: "DN-20", to: item.nodeId, relation: item.paradoxCode }],
      start: "DN-20",
      goal: item.nodeId,
      maxActivations: 4,
      execute: async (nodeId) => {
        const key = `${input.tenantId}:${nodeId}`;
        const cached = cache.get(key);
        if (cached) {
          replayedNodes.add(nodeId);
          return cached;
        }
        executorCallCount += 1;
        try {
          const result = await input.execute(nodeId);
          cache.set(key, result);
          return result;
        } catch (error) {
          const failed = {
            node_id: nodeId,
            status: "FAIL",
            executed: false,
            evidence: { error: error instanceof Error ? error.message : "executor failed" },
          };
          cache.set(key, failed);
          return failed;
        }
      },
    });
    const nodes: CatalogTrackNodeRecord[] = session.activations.map((activation) => {
      const cached = cache.get(`${input.tenantId}:${activation.nodeId}`);
      const executed = cached?.executed !== false && activation.status === "SUCCESS";
      const disposition = dispositionFor(activation.status);
      const output = JSON.stringify(cached?.evidence ?? null);
      return {
        nodeId: activation.nodeId,
        disposition: executed ? "EXECUTED" : disposition === "EXECUTED" ? "FAILED" : disposition,
        executorStatus: activation.status,
        executed,
        replayed: replayedNodes.has(activation.nodeId),
        inputSha256: sha256(JSON.stringify({ tenantId: input.tenantId, nodeId: activation.nodeId, paradoxCode: item.paradoxCode })),
        outputSha256: sha256(output),
        evidenceSha256: activation.evidenceSha256,
      };
    });
    const goal = nodes.find((node) => node.nodeId === item.nodeId);
    const trackDisposition: TrackDisposition = !goal ? "FAILED" : goal.disposition;
    tracks.push({
      paradoxCode: item.paradoxCode,
      theorem: item.theorem,
      edge: { from: "DN-20", to: item.nodeId, relation: item.paradoxCode },
      disposition: trackDisposition,
      reachedGoal: session.reachedGoal,
      isolated: session.isolated,
      nodes,
    });
  }

  const executedNodeIds = [...new Set(tracks.flatMap((track) => track.nodes.filter((node) => node.executed).map((node) => node.nodeId)))].sort();
  const failedNodeIds = [...new Set(tracks.flatMap((track) => track.nodes.filter((node) => node.disposition === "FAILED" || node.disposition === "EXTERNAL_PROVIDER_REQUIRED").map((node) => node.nodeId)))].sort();
  const contradictions = tracks
    .filter((track) => track.disposition === "FAILED" || track.disposition === "EXTERNAL_PROVIDER_REQUIRED")
    .map((track) => `${track.paradoxCode} isolated at ${track.isolated.join(",") || track.edge.to}`);
  const status = selected.length === 0
    ? "NO_CATALOG_TRACK_SELECTED"
    : failedNodeIds.length > 0 ? "TRACKS_EXECUTED_WITH_ISOLATED_FAILURES" : "TRACKS_EXECUTED";
  return {
    contract: "SOLVEX_CATALOG_TRACK_EXECUTION_V1",
    status,
    tenantId: input.tenantId,
    selectedParadoxIds: selected.map((item) => item.paradoxCode),
    notSelectedParadoxIds: notSelected.map((item) => item.paradoxCode),
    executedNodeIds,
    failedNodeIds,
    executorCallCount,
    tracks: tracks.sort((a, b) => a.paradoxCode.localeCompare(b.paradoxCode)),
    sixthPathway: sixthPathway(),
    contradictions,
    releaseAuthorization: "BLOCKED",
    verification: "NOT_VERIFIED",
  };
}

export function refuseUnverifiedLearningAdmission(content: string): { admitted: false; trainingEligibility: "INELIGIBLE"; reason: "UNVERIFIED_MATERIAL_IS_NOT_ADMITTED"; contentSha256: string } {
  return {
    admitted: false,
    trainingEligibility: "INELIGIBLE",
    reason: "UNVERIFIED_MATERIAL_IS_NOT_ADMITTED",
    contentSha256: sha256(content),
  };
}

export async function runDeclaredNodeExecutions(input: {
  tenantId: string;
  nodeIds: readonly string[];
  basis: "EXPLICIT_DOMAIN_ADAPTER" | "TETHER_BUBBLE_PROPAGATION";
  execute: (nodeId: string) => Promise<NodeActivationResult & { executed?: boolean; evidence?: unknown }>;
}): Promise<{
  contract: "SOLVEX_DECLARED_NODE_EXECUTION_V1";
  basis: "EXPLICIT_DOMAIN_ADAPTER" | "TETHER_BUBBLE_PROPAGATION";
  edgeContract: "NOT_A_NEW_TETHER_PATHWAY";
  verification: "NOT_VERIFIED";
  releaseAuthorization: "BLOCKED";
  executedNodeIds: string[];
  nodes: Array<{
    nodeId: string;
    disposition: TrackDisposition;
    executorStatus: string;
    executed: boolean;
    inputSha256: string;
    outputSha256: string;
    evidence: unknown;
  }>;
}> {
  const nodeIds = [...new Set(input.nodeIds)].filter((nodeId) => /^DN-\d{2}$/.test(nodeId)).sort();
  const nodes = [];
  for (const nodeId of nodeIds) {
    const inputSha256 = sha256(JSON.stringify({ tenantId: input.tenantId, nodeId, basis: input.basis }));
    try {
      const result = await input.execute(nodeId);
      const executed = result.status === "SUCCESS" && result.executed !== false;
      const disposition: TrackDisposition = executed ? "EXECUTED" : result.status === "PROVIDER_REQUIRED" ? "EXTERNAL_PROVIDER_REQUIRED" : "FAILED";
      nodes.push({
        nodeId,
        disposition,
        executorStatus: result.status,
        executed,
        inputSha256,
        outputSha256: sha256(JSON.stringify(result.evidence ?? null)),
        evidence: result.evidence ?? null,
      });
    } catch (error) {
      nodes.push({
        nodeId,
        disposition: "FAILED" as const,
        executorStatus: "FAIL",
        executed: false,
        inputSha256,
        outputSha256: sha256(JSON.stringify({ error: error instanceof Error ? error.message : "executor failed" })),
        evidence: { error: error instanceof Error ? error.message : "executor failed" },
      });
    }
  }
  return {
    contract: "SOLVEX_DECLARED_NODE_EXECUTION_V1",
    basis: input.basis,
    edgeContract: "NOT_A_NEW_TETHER_PATHWAY",
    verification: "NOT_VERIFIED",
    releaseAuthorization: "BLOCKED",
    executedNodeIds: nodes.filter((node) => node.executed).map((node) => node.nodeId),
    nodes,
  };
}

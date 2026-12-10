import type { NodeActivationResult } from "./TetherSession";
import { EXECUTABLE_PARADOXES } from "./ParadoxPathway";
import { runSelectedParadoxTracks, type CatalogExecutionReceipt } from "./ParadoxTrackSession";

export interface ActivatedParadoxGateReceipt {
  contract: "SOLVEX_ACTIVATED_PARADOX_GATE_V1";
  status: "PARADOX_EXECUTION_COMPLETE" | "PARADOX_EXECUTION_FAILED";
  tenantId: string;
  activatedParadoxIds: string[];
  executedParadoxIds: string[];
  failedParadoxIds: string[];
  unmappedParadoxIds: string[];
  catalogExecution: CatalogExecutionReceipt;
  verification: "NOT_VERIFIED";
  releaseAuthorization: "BLOCKED";
}

/**
 * A problem may proceed to synthesis only when every activated paradox has
 * an explicitly declared canonical pathway and that pathway completes.
 * Lexical Tether-Bubble node activations are routing signals, not permission
 * to invent new DN-20 edges or treat an inferred node mapping as canonical.
 */
export async function executeActivatedParadoxGate(input: {
  tenantId: string;
  activatedParadoxIds: readonly string[];
  execute: (nodeId: string) => Promise<NodeActivationResult & { executed?: boolean; evidence?: unknown }>;
}): Promise<ActivatedParadoxGateReceipt> {
  const activatedParadoxIds = [...new Set(input.activatedParadoxIds)].sort();
  const canonicalIds = new Set<string>(EXECUTABLE_PARADOXES.map((item) => item.paradoxCode));
  const unmappedParadoxIds = activatedParadoxIds.filter((id) => !canonicalIds.has(id));
  const mappedIds = activatedParadoxIds.filter((id) => canonicalIds.has(id));

  const catalogExecution = await runSelectedParadoxTracks({
    tenantId: input.tenantId,
    activatedParadoxIds: mappedIds,
    execute: input.execute,
  });
  const executedParadoxIds = catalogExecution.tracks
    .filter((track) => activatedParadoxIds.includes(track.paradoxCode) && track.disposition === "EXECUTED")
    .map((track) => track.paradoxCode)
    .sort();
  const failedParadoxIds = [...new Set([
    ...unmappedParadoxIds,
    ...activatedParadoxIds.filter((id) => !executedParadoxIds.includes(id)),
  ])].sort();
  const complete = activatedParadoxIds.length > 0
    && unmappedParadoxIds.length === 0
    && failedParadoxIds.length === 0
    && executedParadoxIds.length === activatedParadoxIds.length
    && catalogExecution.failedNodeIds.length === 0;

  return {
    contract: "SOLVEX_ACTIVATED_PARADOX_GATE_V1",
    status: complete ? "PARADOX_EXECUTION_COMPLETE" : "PARADOX_EXECUTION_FAILED",
    tenantId: input.tenantId,
    activatedParadoxIds,
    executedParadoxIds,
    failedParadoxIds,
    unmappedParadoxIds,
    catalogExecution,
    verification: "NOT_VERIFIED",
    releaseAuthorization: "BLOCKED",
  };
}

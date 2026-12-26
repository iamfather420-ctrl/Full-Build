import { createHash } from "node:crypto";
import { runTetherNetwork, runUniversalTriggers } from "./tether-network";

export interface ParadoxEaterProblem {
  title: string;
  description: string;
  category: string;
  constraints?: string[];
}

export interface ParadoxEaterHypothesis {
  id: string;
  label: string;
  statement: string;
  evidenceTokens: string[];
  provenance: string;
  evidenceUnit: string;
  disputedFeature: string;
}

/**
 * Explicit intake boundary for the Infinite Space Solution Engine.
 *
 * This stage does not claim semantic understanding or proof: it records a
 * canonical problem digest, validates the live registry topology, and hands
 * the normalized intake to the existing Tether Bubble / 54-node router.
 */
export function ingestWithParadoxEater(
  problem: ParadoxEaterProblem,
  hypotheses: ParadoxEaterHypothesis[] = [],
  resolverSelectedParadoxIds: readonly string[] = [],
) {
  const canonicalInput = JSON.stringify({
    title: problem.title.trim(),
    description: problem.description.trim(),
    category: problem.category.trim(),
    constraints: [...(problem.constraints ?? [])].map((item) => item.trim()),
    resolverSelectedParadoxIds: [...new Set(resolverSelectedParadoxIds)].sort(),
    hypotheses: hypotheses.map((item) => ({
      id: item.id,
      label: item.label,
      statement: item.statement,
      evidenceTokens: [...item.evidenceTokens].sort(),
      provenance: item.provenance,
      evidenceUnit: item.evidenceUnit,
      disputedFeature: item.disputedFeature,
    })),
  });
  const inputSha256 = createHash("sha256").update(canonicalInput).digest("hex");
  const tetherNetwork = runTetherNetwork(problem, hypotheses, resolverSelectedParadoxIds);

  if (tetherNetwork.corpus.considered !== 120 ||
      tetherNetwork.corpus.composition.dfrl !== 88 ||
      tetherNetwork.corpus.composition.dh !== 32 ||
      tetherNetwork.brain.canonical_nodes !== 54) {
    throw new Error("PARADOX_EATER_BLOCKED: canonical 120-paradox / 54-node topology is incomplete");
  }

  return {
    receipt: {
      schemaVersion: "SOLVEX_PARADOX_EATER_INTAKE_V1",
      status: "INGESTED_AND_ROUTED",
      inputSha256,
      hypothesisCount: hypotheses.length,
      resolverSelectedParadoxIds: [...new Set(resolverSelectedParadoxIds)].sort(),
      paradoxCorpus: {
        considered: tetherNetwork.corpus.considered,
        composition: tetherNetwork.corpus.composition,
        activated: tetherNetwork.corpus.activated,
      },
      nodeTopology: {
        canonical: tetherNetwork.brain.canonical_nodes,
        activated: tetherNetwork.brain.activated_nodes,
      },
      tetherBubble: {
        eventLinks: tetherNetwork.tether_bubble.event_links,
        topology: tetherNetwork.tether_bubble.topology,
      },
      semantics: "DETERMINISTIC_INTAKE_AND_ROUTING_RECEIPT; NOT FACTUAL_EVIDENCE_OR_PROOF",
    },
    tetherNetwork,
  };
}

/**
 * Node-free intake: evaluate the universal trigger corpus without touching
 * NodeRegistry, Tether node propagation, or the worker grid.
 */
export function ingestUniversalTriggers(
  problem: ParadoxEaterProblem,
  hypotheses: ParadoxEaterHypothesis[] = [],
) {
  const canonicalInput = JSON.stringify({
    title: problem.title.trim(),
    description: problem.description.trim(),
    category: problem.category.trim(),
    constraints: [...(problem.constraints ?? [])].map((item) => item.trim()),
    hypotheses: hypotheses.map((item) => ({
      id: item.id,
      label: item.label,
      statement: item.statement,
      evidenceTokens: [...item.evidenceTokens].sort(),
      provenance: item.provenance,
      evidenceUnit: item.evidenceUnit,
      disputedFeature: item.disputedFeature,
    })),
  });
  const inputSha256 = createHash("sha256").update(canonicalInput).digest("hex");
  const triggerEvaluation = runUniversalTriggers(problem, hypotheses);
  if (triggerEvaluation.corpus.considered !== 120 ||
      triggerEvaluation.corpus.composition.dfrl !== 88 ||
      triggerEvaluation.corpus.composition.dh !== 32 ||
      triggerEvaluation.brain.canonical_nodes !== 0) {
    throw new Error("UNIVERSAL_TRIGGER_INTAKE_BLOCKED: trigger corpus incomplete or node-free boundary violated");
  }
  return {
    receipt: {
      schemaVersion: "SOLVEX_UNIVERSAL_TRIGGER_INTAKE_V1",
      status: triggerEvaluation.status,
      inputSha256,
      hypothesisCount: hypotheses.length,
      paradoxCorpus: {
        considered: triggerEvaluation.corpus.considered,
        composition: triggerEvaluation.corpus.composition,
        activated: triggerEvaluation.corpus.activated,
      },
      nodeTopology: { canonical: 0, activated: 0 },
      tetherBubble: { eventLinks: 0, topology: "NOT_RUN_NODE_FREE_MODE" },
      semantics: "UNIVERSAL_TRIGGER_EVALUATION_ONLY_NO_NODE_EXECUTION; NOT FACTUAL_EVIDENCE_OR_PROOF",
    },
    tetherNetwork: triggerEvaluation,
  };
}

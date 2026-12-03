import { createHash } from "node:crypto";
import { REAL_88_PARADOX_REGISTRY } from "../../../../src/data/paradoxData";
import { AUTHORITATIVE_32_DH_CONTRACTS } from "../../../../src/formal/dhAuthoritativeFormalContracts";
import { NodeRegistry } from "../../../../src/nodes/NodeRegistry";

type ParadoxRecord = { id: string; name: string; domain: string; text: string; source: string; scope: string };
type NodeRecord = { id: string; name: string; category: string; purpose: string; mode: string };
type Activation = { id: string; score: number; matched_terms: string[]; status: "ACTIVATED" | "DORMANT" };

const STOP = new Set(["the","and","for","with","from","that","this","into","when","where","what","which","does","not","all","are","can","under","over","its","their","then","than","through","between","within","without","using","based","must","only"]);
function tokens(value: string): Set<string> {
  return new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 2 && !STOP.has(x)));
}
function overlap(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((term) => b.has(term)).sort();
}
function corpus(): ParadoxRecord[] {
  const dfrl = REAL_88_PARADOX_REGISTRY.map((p) => ({
    id: p.code, name: p.name, domain: p.domain,
    text: [p.category, p.classical_antinomy, p.formal_invariant].join(" "),
    source: "src/data/paradoxData.ts", scope: p.model_scope,
  }));
  const dh = AUTHORITATIVE_32_DH_CONTRACTS.map((p) => ({
    id: p.case_id, name: p.name, domain: p.domain,
    text: [p.statement, p.formal_proposition, ...p.assumptions, ...p.axioms, ...p.constraints].join(" "),
    source: p.source_file, scope: p.scope,
  }));
  const all = [...dfrl, ...dh];
  if (dfrl.length !== 88 || dh.length !== 32 || all.length !== 120 || new Set(all.map((p) => p.id)).size !== 120) {
    throw new Error("TETHER_RUNTIME_BLOCKED: source corpus must be exactly 88 DFRL + 32 DH unique records");
  }
  return all;
}

/**
 * Problem-conditioned, event-driven Tether Bubble activation.
 * All 120 source records are considered; only relevant records fire.
 * Runtime links are observed activation events, not a fabricated canonical tether manifest.
 */
export function runTetherNetwork(problem: { title: string; description: string; category: string }) {
  const paradoxes = corpus();
  const nodes = NodeRegistry.getInstance().getAllNodes() as NodeRecord[];
  if (nodes.length !== 54 || new Set(nodes.map((n) => n.id)).size !== 54) {
    throw new Error(`TETHER_RUNTIME_BLOCKED: expected 54 canonical nodes, found ${nodes.length}`);
  }

  const problemTerms = tokens([problem.title, problem.description, problem.category].join(" "));
  const paradoxStates: Activation[] = paradoxes.map((p) => {
    const terms = tokens([p.id, p.name, p.domain, p.text].join(" "));
    const matched = overlap(problemTerms, terms);
    return { id: p.id, score: matched.length, matched_terms: matched, status: matched.length ? "ACTIVATED" : "DORMANT" };
  });
  const active = paradoxStates.filter((p) => p.status === "ACTIVATED");
  const nodeStates = new Map<string, { score: number; matched_terms: Set<string>; fired_by: Set<string> }>();
  const tetherEvents: Array<{ event_id: string; from: string; to: string; relation: string; matched_terms: string[] }> = [];

  // Wave 1: problem signal activates relevant paradox records concurrently.
  // Wave 2: each active paradox fires into the most relevant logical/operational nodes.
  for (const p of active) {
    const record = paradoxes.find((x) => x.id === p.id)!;
    const pTerms = tokens([record.id, record.name, record.domain, record.text].join(" "));
    const ranked = nodes.map((node) => {
      const nTerms = tokens([node.id, node.name, node.category, node.purpose].join(" "));
      const matched = overlap(pTerms, nTerms);
      return { node, matched };
    }).filter((x) => x.matched.length > 0)
      .sort((a, b) => b.matched.length - a.matched.length || a.node.id.localeCompare(b.node.id))
      .slice(0, 3);
    for (const hit of ranked) {
      const current = nodeStates.get(hit.node.id) ?? { score: 0, matched_terms: new Set<string>(), fired_by: new Set<string>() };
      current.score += hit.matched.length;
      hit.matched.forEach((term) => current.matched_terms.add(term));
      current.fired_by.add(p.id);
      nodeStates.set(hit.node.id, current);
      const payload = { from: p.id, to: hit.node.id, relation: "problem-conditioned semantic activation", matched_terms: hit.matched };
      tetherEvents.push({ event_id: createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24), ...payload });
    }
  }

  const activatedNodes = [...nodeStates.entries()].map(([id, state]) => ({
    id, activation_score: state.score, matched_terms: [...state.matched_terms].sort(), fired_by: [...state.fired_by].sort(),
  })).sort((a, b) => b.activation_score - a.activation_score || a.id.localeCompare(b.id));

  return {
    model: "TETHER_BUBBLE_EVENT_DRIVEN_GRAPH_V1",
    status: active.length && activatedNodes.length ? "ACTIVATION_PROPAGATED" : "NO_RELEVANT_ACTIVATION",
    execution_semantics: "CONCURRENT_PROBLEM_CONDITIONED_ACTIVATION_WITH_NODE_PROPAGATION",
    corpus: { considered: paradoxes.length, activated: active.length, dormant: paradoxes.length - active.length, composition: { dfrl: 88, dh: 32 } },
    brain: { canonical_nodes: nodes.length, activated_nodes: activatedNodes.length, activated_node_ids: activatedNodes.map((n) => n.id) },
    tether_bubble: {
      event_links: tetherEvents.length,
      topology: "RUNTIME_DERIVED_ACTIVATION_EVENTS_NOT_CANONICAL_MANIFEST",
      events: tetherEvents,
    },
    paradox_activations: paradoxStates,
    node_activations: activatedNodes,
    proof_boundary: {
      status: "NOT_PERFORMED_BY_TETHER_ROUTER",
      note: "Activation and semantic relevance are routing signals, not formal proof, factual evidence, or independent verification.",
    },
  };
}

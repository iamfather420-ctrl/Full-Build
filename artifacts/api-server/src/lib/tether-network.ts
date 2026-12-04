import { createHash } from "node:crypto";
import { REAL_88_PARADOX_REGISTRY } from "../../../../src/data/paradoxData";
import { AUTHORITATIVE_32_DH_CONTRACTS } from "../../../../src/formal/dhAuthoritativeFormalContracts";
import { NodeRegistry } from "../../../../src/nodes/NodeRegistry";

type ParadoxRecord = { id: string; name: string; domain: string; text: string; source: string; scope: string };
type NodeRecord = { id: string; name: string; category: string; purpose: string; mode: string };
type Activation = { id: string; score: number; matched_terms: string[]; named_matched_terms: string[]; status: "ACTIVATED" | "DORMANT"; activation_basis: "CORPUS_DERIVED_MATCH" | "EXPLICIT_DOMAIN_ADAPTER" | "NONE"; domain_adapter_id?: string; adapter_rationale?: string };
type EvidenceHypothesis = { id: string; label: string; statement: string; evidenceTokens: string[]; provenance: string; evidenceUnit: string; disputedFeature: string };

const STOP = new Set([
  "the","and","for","with","from","that","this","into","when","where","what","which","does","not","all","are","can","under","over","its","their","then","than","through","between","within","without","using","based","must","only","paradox","contradiction","conflict","problem","issue","solution","analysis","system","theory","unresolved",
  // Generic enterprise vocabulary must not create spurious paradox or node activation.
  "enterprise","organization","organizations","business","company","companies","supplier","suppliers",
  "vendor","vendors","third","fourth","party","parties","supply","chain","software","cyber","security",
  "risk","risks","resilience","dependency","dependencies","provider","providers","cloud","service","services",
  "data","access","privilege","process","processes","contract","contracts","procurement","legal","operations",
  "operational","incident","incidents","evidence","verified","verification","proof","source","sources",
  "public","report","global","large","critical","impact","owner","owners","workflow","workflows",
  "integration","integrations","audit","auditable","privacy","confidentiality","continuity","recovery",
  "concentration","exposure","baseline","measurement","measurements","human","authorization","approval",
  "approved","candidate","customer","customers","challenge","challenges","vulnerability","vulnerabilities",
  "subcontractor","subcontractors","hosting","region","regions","assessment","assessments","questionnaire",
  "questionnaires","current","records","record","known","unknown","missing","stale","fragmented"
]);
function tokens(value: string): Set<string> {
  return new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 2 && !STOP.has(x)));
}
function overlap(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((term) => b.has(term)).sort();
}

type DomainAdapter = {
  id: string;
  matchedSignature: string[];
  paradoxMappings: Array<{ paradoxId: string; rationale: string; signals: string[] }>;
  nodeMappings: Record<string, string[]>;
  semantics: string;
};

/**
 * Curated, auditable domain bridge for the SAP↔SaaS integration pattern.
 * It only fires when the problem explicitly names SAP, SaaS, bidirectional
 * integration/connector, and schema/mapping/order/payload concerns.
 * These are routing analogies, not proof that a paradox is a business fact.
 */
// Curated domain routing is an analogy for candidate selection, never semantic proof or factual evidence.
function resolveDomainAdapter(problem: { title: string; description: string; category: string }): DomainAdapter | null {
  const source = [problem.title, problem.description, problem.category].join(" ").toLowerCase();
  const signature = [
    /\bsap\b/.test(source),
    /\bsaas\b/.test(source),
    /bi[- ]directional|bidirectional/.test(source),
    /integration|connector/.test(source),
    /schema|mapping|sales.?order|payload/.test(source),
  ];
  if (!signature.every(Boolean)) return null;
  return {
    id: "SAP_SAAS_BIDIRECTIONAL_INTEGRATION_V1",
    matchedSignature: ["SAP", "SaaS", "bidirectional", "integration-or-connector", "schema-or-mapping-or-order-or-payload"],
    paradoxMappings: [
      {
        paradoxId: "DFRL-P-018",
        rationale: "Two Generals models the acknowledgement/coordination limit over an unreliable communication link; relevant to delivery acknowledgement, retries and duplicate-safe processing.",
        signals: ["delivery acknowledgement", "retry", "idempotency", "unreliable communication"],
      },
      {
        paradoxId: "DFRL-P-019",
        rationale: "FLP models asynchronous progress under possible process failure; relevant to timeout, retry, ordering and recovery semantics in distributed integration.",
        signals: ["asynchronous delivery", "timeout", "process failure", "recovery"],
      },
    ],
    nodeMappings: {
      "DFRL-P-018": ["DN-45", "DN-48", "DN-54"],
      "DFRL-P-019": ["DN-46", "DN-47", "DN-48", "DN-54"],
    },
    semantics: "CURATED_DOMAIN_ROUTING_ANALOGY_ONLY_NOT_SEMANTIC_PROOF_OR_FACTUAL_EVIDENCE",
  };
}

function analyzeCompetingHypotheses(hypotheses: EvidenceHypothesis[], paradoxes: ParadoxRecord[]) {
  if (!hypotheses.length) return null;
  const normalized = hypotheses.map((hypothesis) => ({ ...hypothesis, normalizedTokens: tokens(hypothesis.evidenceTokens.join(" ")) }));
  const shared = normalized.length > 1
    ? [...normalized.map((h) => h.normalizedTokens).reduce((a, b) => new Set([...a].filter((x) => b.has(x))))].sort()
    : [];
  const branches = normalized.map((hypothesis) => {
    const discriminating = [...hypothesis.normalizedTokens].filter((term) => !shared.includes(term)).sort();
    const matches = paradoxes.map((paradox) => ({
      paradoxId: paradox.id,
      matchedTerms: overlap(new Set(discriminating), tokens([paradox.id, paradox.name, paradox.domain, paradox.text].join(" "))),
    })).filter((item) => item.matchedTerms.length > 0);
    return {
      id: hypothesis.id, label: hypothesis.label, statement: hypothesis.statement,
      provenance: hypothesis.provenance, evidenceUnit: hypothesis.evidenceUnit,
      disputedFeature: hypothesis.disputedFeature, evidenceTokens: [...hypothesis.normalizedTokens].sort(),
      sharedEvidenceTokens: shared, discriminatingEvidenceTokens: discriminating,
      branchSpecificParadoxMatches: matches,
      branchSpecificParadoxMatchCount: matches.length,
      branchSpecificActivation: {
        status: matches.length ? "BRANCH_SPECIFIC_ROUTING_MATCHES_FOUND" : "NO_BRANCH_SPECIFIC_PARADOX_MATCH",
        activatedParadoxIds: matches.map((item) => item.paradoxId),
        activationCount: matches.length,
        semantics: "DISCRIMINATING_SIGN_ID_OVERLAP_ONLY; NOT SEMANTIC DECIPHERMENT",
      },
      semantics: "EVIDENCE_TOKEN_COMPARISON_ONLY; NOT SEMANTIC DECIPHERMENT",
    };
  });
  const sameUnit = new Set(normalized.map((h) => h.evidenceUnit)).size === 1;
  const sameFeature = new Set(normalized.map((h) => h.disputedFeature)).size === 1;
  return {
    schemaVersion: "SOLVEX_HYPOTHESIS_BRANCHES_V1",
    comparisonMode: "BRANCH_ISOLATED_DISCRIMINATING_EVIDENCE",
    hypotheses: branches, sharedEvidenceTokens: shared,
    conflictDetected: normalized.length > 1 && sameUnit && sameFeature,
    adjudication: "UNRESOLVED",
    adjudicationReason: "The router can compare branch-specific evidence tokens but has no independent, domain-specific evidence model or validated adjudicator to select between the competing claims.",
    proofBoundary: "A paradox match, token overlap, or activation event is not evidence that a sign reading is correct.",
  };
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
export function runTetherNetwork(problem: { title: string; description: string; category: string }, hypotheses: EvidenceHypothesis[] = []) {
  const paradoxes = corpus();
  const hypothesisAnalysis = analyzeCompetingHypotheses(hypotheses, paradoxes);
  const domainAdapter = resolveDomainAdapter(problem);
  const nodes = NodeRegistry.getInstance().getAllNodes() as NodeRecord[];
  if (nodes.length !== 54 || new Set(nodes.map((n) => n.id)).size !== 54) {
    throw new Error(`TETHER_RUNTIME_BLOCKED: expected 54 canonical nodes, found ${nodes.length}`);
  }

  const problemTerms = tokens([problem.title, problem.description, problem.category].join(" "));
  // Corpus-derived inverse-document-frequency guard: words shared by many
  // paradox records are not discriminating evidence and cannot trigger firing.
  const paradoxTermSets = paradoxes.map((p) => tokens([p.id, p.name, p.domain, p.text].join(" ")));
  const documentFrequency = new Map<string, number>();
  for (const terms of paradoxTermSets) {
    for (const term of terms) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
  }
  const maxDocumentFrequency = Math.max(2, Math.floor(paradoxes.length * 0.04));
  const discriminatingProblemTerms = new Set([...problemTerms].filter((term) =>
    (documentFrequency.get(term) ?? 0) <= maxDocumentFrequency
  ));
  const minimumDistinctSignals = 2;
  const paradoxStates: Activation[] = paradoxes.map((p, index) => {
    const matched = overlap(discriminatingProblemTerms, paradoxTermSets[index]);
    // At least one discriminating signal must match the paradox identity/domain,
    // not merely a generic phrase buried in its formal description.
    const namedTerms = tokens([p.id, p.name, p.domain].join(" "));
    const namedMatched = overlap(discriminatingProblemTerms, namedTerms);
    const adapterMapping = domainAdapter?.paradoxMappings.find((mapping) => mapping.paradoxId === p.id);
    const corpusActivated = matched.length >= minimumDistinctSignals && namedMatched.length >= 1;
    const activated = corpusActivated || Boolean(adapterMapping);
    return {
      id: p.id,
      score: matched.length + (adapterMapping ? adapterMapping.signals.length : 0),
      matched_terms: matched,
      named_matched_terms: namedMatched,
      status: activated ? "ACTIVATED" : "DORMANT",
      activation_basis: adapterMapping ? "EXPLICIT_DOMAIN_ADAPTER" : corpusActivated ? "CORPUS_DERIVED_MATCH" : "NONE",
      ...(adapterMapping ? { domain_adapter_id: domainAdapter!.id, adapter_rationale: adapterMapping.rationale } : {}),
    };
  });
  const active = paradoxStates.filter((p) => p.status === "ACTIVATED");
  const executionTrace: Array<Record<string, unknown>> = [];
  let traceSequence = 0;
  const recordTrace = (entry: Record<string, unknown>) => {
    const sequence = ++traceSequence;
    const event = { sequence, ...entry };
    const eventId = createHash("sha256").update(JSON.stringify(event)).digest("hex").slice(0, 24);
    executionTrace.push({ event_id: eventId, ...event });
  };
  // Keep each competing claim isolated and record its discriminating evidence comparison.
  for (const branch of hypothesisAnalysis?.hypotheses ?? []) {
    recordTrace({
      kind: "HYPOTHESIS_BRANCH_COMPARISON",
      source: "EVIDENCE_HYPOTHESIS",
      destination: branch.id,
      trigger_evidence: branch.discriminatingEvidenceTokens,
      message: {
        shared_evidence_tokens: branch.sharedEvidenceTokens,
        branch_specific_paradox_match_count: branch.branchSpecificParadoxMatchCount,
        branch_specific_activation_status: branch.branchSpecificActivation.status,
      },
      state_before: { adjudication: "NOT_EVALUATED" },
      state_after: { adjudication: "UNRESOLVED" },
      response: branch.branchSpecificActivation.status,
      semantics: "ISOLATED_EVIDENCE_TOKEN_COMPARISON; NOT SEMANTIC_DECIPHERMENT_OR_PROOF",
    });
  }
  // Record the actual lexical evidence that caused each paradox record to activate.
  for (const activation of active) {
    recordTrace({
      kind: "PARADOX_ACTIVATION",
      source: "PROBLEM_INPUT",
      destination: activation.id,
      trigger_evidence: activation.matched_terms,
      message: { activation_score: activation.score, status: activation.status },
      state_before: { status: "DORMANT", score: 0 },
      state_after: { status: activation.status, score: activation.score },
      response: "ACTIVATED_BY_TOKEN_OVERLAP",
      semantics: "OBSERVED_DETERMINISTIC_ROUTING_EVENT_NOT_FREE_FORM_REASONING",
    });
  }
  const nodeStates = new Map<string, { score: number; matched_terms: Set<string>; fired_by: Set<string> }>();
  const tetherEvents: Array<{ event_id: string; from: string; to: string; relation: string; matched_terms: string[]; activation_basis: string }> = [];

  // Wave 1: problem signal activates relevant paradox records concurrently.
  // Wave 2: each active paradox fires into the most relevant logical/operational nodes.
  for (const p of active) {
    const record = paradoxes.find((x) => x.id === p.id)!;
    const pTerms = tokens([record.id, record.name, record.domain, record.text].join(" "));
    const lexicalRanked = nodes.map((node) => {
      const nTerms = tokens([node.id, node.name, node.category, node.purpose].join(" "));
      const matched = overlap(pTerms, nTerms);
      return { node, matched, activationBasis: "CORPUS_LEXICAL_PROPAGATION" };
    }).filter((x) => x.matched.length > 0)
      .sort((a, b) => b.matched.length - a.matched.length || a.node.id.localeCompare(b.node.id))
      .slice(0, 3);
    const adapterNodeIds = domainAdapter?.nodeMappings[p.id] ?? [];
    const adapterRanked = nodes.filter((node) => adapterNodeIds.includes(node.id))
      .map((node) => ({ node, matched: ["sap-integration-domain-adapter"], activationBasis: "EXPLICIT_DOMAIN_ADAPTER" }));
    const rankedById = new Map<string, { node: NodeRecord; matched: string[]; activationBasis: string }>();
    for (const hit of lexicalRanked) rankedById.set(hit.node.id, hit);
    for (const hit of adapterRanked) {
      const prior = rankedById.get(hit.node.id);
      rankedById.set(hit.node.id, prior
        ? { ...prior, matched: [...new Set([...prior.matched, ...hit.matched])], activationBasis: "LEXICAL_AND_EXPLICIT_DOMAIN_ADAPTER" }
        : hit);
    }
    const ranked = [...rankedById.values()];
    for (const hit of ranked) {
      const current = nodeStates.get(hit.node.id) ?? { score: 0, matched_terms: new Set<string>(), fired_by: new Set<string>() };
      const before = {
        activation_score: current.score,
        matched_terms: [...current.matched_terms].sort(),
        fired_by: [...current.fired_by].sort(),
      };
      current.score += hit.matched.length;
      hit.matched.forEach((term) => current.matched_terms.add(term));
      current.fired_by.add(p.id);
      nodeStates.set(hit.node.id, current);
      const payload = { from: p.id, to: hit.node.id, relation: "problem-conditioned deterministic routing", matched_terms: hit.matched, activation_basis: hit.activationBasis };
      const eventId = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24);
      tetherEvents.push({ event_id: eventId, ...payload });
      recordTrace({
        kind: "NODE_RECEIVE_AND_AGGREGATE",
        source: p.id,
        destination: hit.node.id,
        trigger_evidence: hit.matched,
        message: { relation: payload.relation, matched_terms: hit.matched, activation_basis: hit.activationBasis },
        state_before: before,
        state_after: {
          activation_score: current.score,
          matched_terms: [...current.matched_terms].sort(),
          fired_by: [...current.fired_by].sort(),
        },
        response: "MATCHED_TERMS_ACCEPTED_AND_AGGREGATED",
        semantics: "RECORDED_ROUTER_STATE_CHANGE; NODE_INTERNAL_REASONING_NOT_IMPLEMENTED_OR_INFERRED",
      });
    }
  }

  const activatedNodes = [...nodeStates.entries()].map(([id, state]) => ({
    id, activation_score: state.score, matched_terms: [...state.matched_terms].sort(), fired_by: [...state.fired_by].sort(),
  })).sort((a, b) => b.activation_score - a.activation_score || a.id.localeCompare(b.id));

  return {
    model: "TETHER_BUBBLE_EVENT_DRIVEN_GRAPH_V1",
    domain_adapter: domainAdapter ? { id: domainAdapter.id, matched_signature: domainAdapter.matchedSignature, mappings: domainAdapter.paradoxMappings, node_mappings: domainAdapter.nodeMappings, semantics: domainAdapter.semantics } : null,
    status: active.length && activatedNodes.length ? "ACTIVATION_PROPAGATED" : "NO_RELEVANT_ACTIVATION",
    execution_semantics: "CONCURRENT_PROBLEM_CONDITIONED_ACTIVATION_WITH_NODE_PROPAGATION",
    corpus: { considered: paradoxes.length, activated: active.length, dormant: paradoxes.length - active.length, composition: { dfrl: 88, dh: 32 }, domainAdapterId: domainAdapter?.id ?? null, activationPolicy: { method: "CORPUS_DERIVED_DOCUMENT_FREQUENCY_AND_IDENTITY_MATCH", maxDocumentFrequency, minimumDistinctSignals, requiresNamedOrDomainMatch: true, discriminatingInputTerms: [...discriminatingProblemTerms].sort() } },
    brain: { canonical_nodes: nodes.length, activated_nodes: activatedNodes.length, activated_node_ids: activatedNodes.map((n) => n.id) },
    tether_bubble: {
      event_links: tetherEvents.length,
      topology: "RUNTIME_DERIVED_ACTIVATION_EVENTS_NOT_CANONICAL_MANIFEST",
      events: tetherEvents,
    },
    execution_trace: {
      schema_version: "SOLVEX_TETHER_TRACE_V1",
      event_count: executionTrace.length,
      event_kinds: ["HYPOTHESIS_BRANCH_COMPARISON", "PARADOX_ACTIVATION", "NODE_RECEIVE_AND_AGGREGATE"],
      semantics: "AUDITABLE_DETERMINISTIC_ROUTER_TRACE; NOT A TRANSCRIPT OF NODE THOUGHTS",
      events: executionTrace,
    },
    hypothesis_analysis: hypothesisAnalysis,
    paradox_activations: paradoxStates,
    node_activations: activatedNodes,
    proof_boundary: {
      status: "NOT_PERFORMED_BY_TETHER_ROUTER",
      note: "Activation and semantic relevance are routing signals, not formal proof, factual evidence, or independent verification.",
    },
  };
}

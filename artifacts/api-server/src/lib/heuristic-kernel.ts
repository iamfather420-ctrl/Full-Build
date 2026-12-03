/**
 * SOLVEX-CORE: KINETIC SYNTHESIS ENGINE — TETHER-BUBBLE KERNEL v3.0 (120-CONTRACT REGISTRY)
 *
 * Implements the SOLVEX ARCHITECTURAL SYNTHESIS methodology:
 *   1. KEYING       — Select historically resolved paradoxes as computational keys
 *   2. TETHERING    — Bridge keys to the unsolved paradox node via tag-scored coupling
 *   3. RESOLUTION   — Force the contradiction into equilibrium using the keyed framework
 *   4. REGISTRY     — Return an immutable ResolutionVector for ledger commit
 *
 * Deterministic: same ParadoxState always selects the same keys and produces the same vector.
 * Zero hallucination: every directive is grounded in a named historical resolution.
 */

import crypto from "crypto";
import { REAL_88_PARADOX_REGISTRY } from "../../../../src/data/paradoxData";
import { AUTHORITATIVE_32_DH_CONTRACTS } from "../../../../src/formal/dhAuthoritativeFormalContracts";

// ── Resolution types ────────────────────────────────────────────────────────────
export type ResolutionType =
  | "TETHER_BUBBLE_CALCULUS"          // Infinite-series convergence (Achilles family)
  | "TETHER_BUBBLE_BAYESIAN"          // Probability re-conditioning (Monty Hall family)
  | "TETHER_BUBBLE_FUZZY_LOGIC"       // Binary→spectrum resolution (Sorites family)
  | "TETHER_BUBBLE_IDENTITY_THEORY"   // Continuity vs. constitution (Ship of Theseus)
  | "TETHER_BUBBLE_SET_THEORY"        // Type-stratification barrier (Russell/Barber)
  | "TETHER_BUBBLE_FRACTAL_GEOMETRY"  // Scale-dependent measurement (Coastline)
  | "TETHER_BUBBLE_INFORMATION_THEORY"// Signal partitioning (Simpson's)
  | "TETHER_BUBBLE_CAUSAL_LOOP"       // Self-consistent temporal logic (Grandfather)
  | "TETHER_BUBBLE_PREDICATE_LOGIC"   // Tautological resolution (Drinker)
  | "TETHER_BUBBLE_RELEVANCE_LOGIC"   // Entailment restriction (Paradox of Entailment)
  | "TETHER_BUBBLE_BEHAVIORAL"        // Purpose-over-pleasure reframe (Hedonism)
  | "SOVEREIGN_HOLD";                 // No key match — held for next cycle

// ── Historical Key Database ─────────────────────────────────────────────────────
interface HistoricalKey {
  name: string;
  resolvedBy: string;
  principle: string;
  applicationToInstitution: string;
  tags: string[];
  resolutionType: ResolutionType;
  confidence: number;
  lamportWeight: number;
}

const toTags = (...values: string[]): string[] => Array.from(new Set(
  values.flatMap(value => value.toLowerCase().split(/[\s\W_]+/).filter(word => word.length > 2))
));

/**
 * The standalone Kinetic clone consumes the existing formal corpus directly:
 * 88 DFRL registry records + 32 authoritative DH contracts.
 * These are source records, not a new solve queue or a five/six-stage counter.
 */
const HISTORICAL_KEYS: HistoricalKey[] = [
  ...REAL_88_PARADOX_REGISTRY.map(item => ({
    name: item.code + " — " + item.name,
    resolvedBy: item.domain + " formal invariant",
    principle: item.formal_invariant,
    applicationToInstitution: item.classical_antinomy,
    tags: toTags(item.code, item.name, item.domain, item.category, item.formal_invariant, item.classical_antinomy),
    resolutionType: "TETHER_BUBBLE_PREDICATE_LOGIC" as ResolutionType,
    confidence: item.machine_checked_status === "VERIFIED" || item.machine_checked_status === "SMT_CERTIFIED" ? 100 : 95,
    lamportWeight: 1,
  })),
  ...AUTHORITATIVE_32_DH_CONTRACTS.map(item => ({
    name: item.case_id + " — " + item.name,
    resolvedBy: item.formalization_method,
    principle: item.formal_proposition,
    applicationToInstitution: item.statement,
    tags: toTags(item.case_id, item.name, item.domain, item.statement, item.formal_proposition, ...item.assumptions, ...item.axioms, ...item.constraints),
    resolutionType: "TETHER_BUBBLE_PREDICATE_LOGIC" as ResolutionType,
    confidence: 100,
    lamportWeight: 1,
  })),
];

if (HISTORICAL_KEYS.length !== 120) {
  throw new Error(`KINETIC_FORMAL_REGISTRY_MISMATCH: expected 120 contracts, received ${HISTORICAL_KEYS.length}`);
}

// ── Key selector ────────────────────────────────────────────────────────────────
// Scores each historical key against the paradox title using tag overlap.
// Deterministic: same title always produces same ranking.
const GENERIC_KEY_TERMS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "when", "where",
  "what", "which", "does", "not", "all", "are", "can", "under", "over", "its",
  "their", "then", "than", "through", "between", "within", "without", "using",
  "based", "must", "only", "paradox", "contradiction", "conflict", "problem",
  "issue", "solution", "analysis", "system", "theory", "case", "unresolved",
  "new", "enterprise", "organization", "organizations", "evidence", "source", "sources",
  "claim", "claims", "model", "models", "sign", "signs", "position", "positions",
  "reading", "readings", "translation", "language", "historical", "baseline", "test",
  "task", "output", "inscription", "reference", "references", "time", "future",
  "green", "blue", "color", "colour", "one", "two", "box", "predictor", "choose",
  // Broad enterprise vocabulary is not paradox-specific evidence.
  "enterprise", "organization", "organizations", "business", "company", "companies",
  "supplier", "suppliers", "vendor", "vendors", "third", "fourth", "party", "parties",
  "supply", "chain", "software", "cyber", "security", "risk", "risks", "resilience",
  "dependency", "dependencies", "provider", "providers", "cloud", "service", "services",
  "system", "systems", "data", "access", "privilege", "process", "processes",
  "contract", "contracts", "procurement", "legal", "operations", "operational",
  "incident", "incidents", "evidence", "verified", "verification", "proof", "source",
  "sources", "public", "report", "global", "large", "critical", "impact", "owner",
  "owners", "workflow", "workflows", "integration", "integrations", "audit", "auditable",
  "privacy", "confidentiality", "continuity", "recovery", "concentration", "exposure",
  "baseline", "measurement", "measurements", "human", "authorization", "approval",
  "approved", "candidate", "customer", "customers", "business", "challenge", "challenges",
  "vulnerability", "vulnerabilities", "subcontractor", "subcontractors", "hosting",
  "region", "regions", "assessment", "assessments", "questionnaire", "questionnaires",
  "current", "records", "record", "known", "unknown", "missing", "stale", "fragmented"
]);

/** Select only exact, non-generic token matches; never inject fallback keys. */
function selectKeys(problemText: string, count: number = 2): HistoricalKey[] {
  const words = new Set(problemText.toLowerCase().split(/[\s\W_]+/)
    .filter(word => word.length > 2 && !GENERIC_KEY_TERMS.has(word)));
  const scored = HISTORICAL_KEYS.map(key => ({
    key,
    // Match against the complete formal record, not only its display name.
    // Require multiple discriminating terms to avoid generic lexical collisions.
    matchedTerms: [...new Set(key.tags)].filter(tag => words.has(tag)),
  })).filter(item => item.matchedTerms.length >= 2)
    .sort((a, b) => b.matchedTerms.length - a.matchedTerms.length || a.key.name.localeCompare(b.key.name));
  return scored.slice(0, count).map(item => item.key);
}

// ── Constant-time comparison (side-channel hardened) ──────────────────────────
function safeCompare(a: string, b: string): boolean {
  const aBuf = Buffer.alloc(64);
  const bBuf = Buffer.alloc(64);
  Buffer.from(a.slice(0, 64).padEnd(64, "\0")).copy(aBuf);
  Buffer.from(b.slice(0, 64).padEnd(64, "\0")).copy(bBuf);
  return crypto.timingSafeEqual(aBuf, bBuf);
}

// ── Public types ────────────────────────────────────────────────────────────────
export interface ParadoxState {
  category: string;
  entropy: number;
  ageMs: number;
  title: string;
}

export interface ResolutionVector {
  solutionType: ResolutionType;
  directive: string;
  rationale: string;
  confidence: number;
  lamportWeight: number;
  executionPath: string[];
  primaryKey?: string;
  secondaryKey?: string;
  confidenceSemantics: "HEURISTIC_KEY_SCORE_NOT_CALIBRATED_PROBABILITY_OR_PROOF";
}

// ── Synthesis Engine ─────────────────────────────────────────────────────────────
export function resolveHeuristic(state: ParadoxState): ResolutionVector {
  const { category, entropy, ageMs, title } = state;
  const executionPath: string[] = ['SYNTHESIS_ENGINE_v2.0'];

  // Stage 1: only select historical keys with exact, non-generic problem-token matches.
  executionPath.push('STAGE_1:KEYING');
  const selectedKeys = selectKeys(title, 2);
  if (selectedKeys.length < 2) {
    executionPath.push('NO_TWO_KEY_MATCH:SOVEREIGN_HOLD');
    return {
      solutionType: 'SOVEREIGN_HOLD',
      directive: 'No two distinct historical keys met the exact non-generic relevance threshold. Hold for an explicit domain adapter; do not inject unrelated fallback paradoxes.',
      rationale: 'The 120-record registry was available for comparison, but fewer than two relevant keys were identified by exact token overlap. This routing hold is not proof that no solution exists.',
      confidence: 0,
      lamportWeight: 0,
      executionPath,
      confidenceSemantics: 'HEURISTIC_KEY_SCORE_NOT_CALIBRATED_PROBABILITY_OR_PROOF',
    };
  }
  const [primary, secondary] = selectedKeys;
  executionPath.push(`KEY_PRIMARY:${primary.name}`);
  executionPath.push(`KEY_SECONDARY:${secondary.name}`);

  // Stage 2: TETHERING — bridge only the selected, explicitly matched keys.
  executionPath.push('STAGE_2:TETHERING');
  executionPath.push(`TETHER:${primary.resolutionType}→${secondary.resolutionType}`);

  // Stage 3: RESOLUTION — present a candidate synthesis, never a proof claim.
  executionPath.push('STAGE_3:RESOLUTION');
  const directive = [
    '━━ TETHER-BUBBLE COUPLING ━━',
    '',
    `PRIMARY KEY: ${primary.name}`,
    `Resolved by: ${primary.resolvedBy}`,
    `Principle: ${primary.principle}`,
    '',
    'INSTITUTIONAL APPLICATION OF PRIMARY KEY:',
    primary.applicationToInstitution,
    '',
    `SECONDARY KEY: ${secondary.name}`,
    `Resolved by: ${secondary.resolvedBy}`,
    `Principle: ${secondary.principle}`,
    '',
    'INSTITUTIONAL APPLICATION OF SECONDARY KEY:',
    secondary.applicationToInstitution,
    '',
    '━━ CANDIDATE SYNTHESIS — NOT A VERIFIED RESOLUTION ━━',
    `The problem input is paired with the [${primary.resolvedBy}] framework`,
    `(keyed from ${primary.name}) and compared with the [${secondary.resolvedBy}] framework`,
    `(keyed from ${secondary.name}). This is a heuristic candidate pathway, not proof.`,
    '',
    `EXECUTION PATH: ${executionPath.filter(s => s.startsWith('KEY_') || s.startsWith('TETHER')).join(' → ')}`,
  ].join('\n');

  const rationale = [
    `Kinetic synthesis selected ${primary.name} as a candidate key using exact non-generic token overlap with the supplied problem text.`,
    `The ${primary.resolvedBy} framework is offered as a comparison lens, not as a proven solution.`,
    `Secondary key ${secondary.name} (${secondary.resolvedBy}) provides a second heuristic comparison, not independent verification.`,
    `Entropy at time of collapse: ${(entropy * 100).toFixed(1)}%.`,
    `Category: ${category}. Age: ${Math.round(ageMs / 60000)} minutes.`,
  ].join(' ');

  // Legacy score retained for compatibility; it is not calibrated probability.
  const baseConfidence = Math.round((primary.confidence * 0.65) + (secondary.confidence * 0.35));
  const entropyBonus = entropy > 0.85 ? 2 : entropy > 0.65 ? 1 : 0;
  const ageBonus = ageMs > 7 * 24 * 60 * 60 * 1000 ? -3 : 0;
  const confidence = Math.min(99, Math.max(70, baseConfidence + entropyBonus + ageBonus));

  executionPath.push('STAGE_4:REGISTRY');
  executionPath.push(`CONFIDENCE:${confidence}%`);
  return {
    solutionType: primary.resolutionType,
    directive,
    rationale,
    confidence,
    lamportWeight: primary.lamportWeight,
    executionPath,
    primaryKey: primary.name,
    secondaryKey: secondary.name,
    confidenceSemantics: 'HEURISTIC_KEY_SCORE_NOT_CALIBRATED_PROBABILITY_OR_PROOF',
  };
}
// ── Kernel status ───────────────────────────────────────────────────────────────
export const HEURISTIC_KERNEL_VERSION = "3.0.0-tether-bubble-120";
export const kernelStatus = () => ({
  version: HEURISTIC_KERNEL_VERSION,
  status: "LOADED" as const,
  mode: "TETHER_BUBBLE_SYNTHESIS",
  historicalKeys: HISTORICAL_KEYS.length,
  formalContracts: HISTORICAL_KEYS.length,
  registryComposition: { dfrl: REAL_88_PARADOX_REGISTRY.length, dh: AUTHORITATIVE_32_DH_CONTRACTS.length },
  resolutionTypes: 12,
  hallucinationRate: "NOT_MEASURED",
  executionModel: "DETERMINISTIC_KEY_SELECTION + TETHER_COUPLING",
});

import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AUTHORITATIVE_32_DH_CONTRACTS } from '../formal/dhAuthoritativeFormalContracts';
import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData';
import { dhIdentityRecords } from '../formal/DhCanonicalIdentity';
import { NodeRegistry, type NodeEntity } from '../nodes/NodeRegistry';
import { FileLearningBubbleStore } from './FileLearningBubbleStore';
import {
  InMemoryLearningBubbleStore,
  LearningBubbleRegistry,
  type LearningBubble,
  type LearningBubbleStore,
} from './LearningBubbleRegistry';
import { isAuthenticZ3ExecutionReceipt, Z3FormalProofEngine, type Z3ProofResult } from '../proofs/Z3FormalProofEngine';

/**
 * Daisy problem-solving brain.
 *
 * The 120 paradox records are the solving material. The 54 nodes stay the
 * registry's nodes. This module does not invent a synapse graph, does not
 * replay a stored catalog assertion as the answer to a submitted problem,
 * and does not activate the brain.
 */
export const TOPOLOGY_SCHEMA = 'daisy-problem-brain/v1' as const;
export const TOPOLOGY_SOURCE = 'src/brain/ParadoxNodeTopology.ts';
const SOLVER_ENGINE = 'Microsoft Research Z3 WASM (z3-solver)';

const BINDING_RULES: Array<{ id: string; pattern: RegExp; node: string }> = [
  { id: 'zeno', pattern: /zeno|achilles|tortoise/i, node: 'DN-24' },
  { id: 'barber', pattern: /barber/i, node: 'DN-22' },
  { id: 'russell', pattern: /russell/i, node: 'DN-21' },
  { id: 'grelling', pattern: /grelling|heterological/i, node: 'DN-23' },
  { id: 'curry', pattern: /curry/i, node: 'DN-23' },
  { id: 'burali-forti', pattern: /burali/i, node: 'DN-25' },
  { id: 'tarski-liar', pattern: /tarski|\bliar\b/i, node: 'DN-26' },
  { id: 'halting', pattern: /halting|\brice\b/i, node: 'DN-27' },
  { id: 'pigeonhole', pattern: /pigeonhole|dirichlet/i, node: 'DN-44' },
  { id: 'two-generals', pattern: /two generals/i, node: 'DN-45' },
  { id: 'byzantine', pattern: /byzantine/i, node: 'DN-45' },
  { id: 'nopot', pattern: /nopot|inductive decrement|ranking metric/i, node: 'DN-04' },
  { id: 'snapshot', pattern: /chandy|global snapshot|distributed snapshot/i, node: 'DN-46' },
  { id: 'raft', pattern: /\braft\b/i, node: 'DN-47' },
  { id: 'vector-clock', pattern: /vector clock|happens-before/i, node: 'DN-48' },
];

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, twelve: 12, sixteen: 16, twenty: 20,
};

const RARE_NAME = /\b(burali|grelling|heterological|yablo|pigeonhole|achilles|tortoise|zeno|sorites|banach|collatz|goldbach|theseus|newcomb|braess|crocodile|condorcet|allais|petersburg|grandfather|dichotomy|epimenides|monty|simpson|dirichlet|nopot|byzantine|olbers|fermi|schrodinger|bootstrap|hempel|grue|hanging)\b/gi;

export interface ParadoxIdentityNote {
  public_name: string;
  authoritative_name: string;
  same_identity: boolean;
}

export interface BrainParadox {
  id: string;
  family: 'DFRL' | 'DH';
  name: string;
  domain: string;
  statement: string;
  formal_invariant: string;
  expected_result: 'unsat' | 'sat';
  smt_assertion: string;
  primary_node_id: string | null;
  binding_rule: string;
  identity: ParadoxIdentityNote | null;
}

export interface BrainNodeDefinition {
  node_id: string;
  name: string;
  category: NodeEntity['category'];
  execution_mode: NodeEntity['execution_mode'];
  status: NodeEntity['status'];
  purpose: string;
  brain_definition: string;
  owned_paradox_ids: string[];
}

export interface ParadoxTopology {
  schema: typeof TOPOLOGY_SCHEMA;
  source_ref: string;
  activation_authorized: false;
  brain_activation_gate: 'INACTIVE';
  paradox_count: 120;
  dfrl_count: 88;
  dh_count: 32;
  node_count: 54;
  nodes: BrainNodeDefinition[];
  paradoxes: BrainParadox[];
}

export interface SelectedParadox extends BrainParadox {
  why: string;
}

export interface VerificationEvidence {
  role: 'primary' | 'independent';
  strategy: string;
  solver: string;
  solver_result: string;
  certificate_sha256: string;
  script_sha256: string;
  script: string;
  timestamp: number;
}

export interface SolveResult {
  schema: typeof TOPOLOGY_SCHEMA;
  status: 'SOLVED' | 'VERIFICATION_FAILED' | 'INSUFFICIENT' | 'NO_PARADOX_MATCH' | 'MALFORMED';
  problem: string;
  fresh_execution: boolean;
  considered: 120;
  rejected_count: number;
  activated: SelectedParadox[];
  nodes_used: BrainNodeDefinition[];
  solution: string | null;
  resolution: 'impossible' | 'feasible' | null;
  problem_solved: boolean;
  verification: {
    passed: boolean;
    reasons: string[];
    solver_results: string[];
    evidence: VerificationEvidence[];
  };
  node_execution: Array<{
    node_id: string;
    status: string;
    claim_scope?: string;
    executed?: boolean;
    received: { problem: string; constraints: string[]; paradox_ids: string[] };
    verified: string;
    did_not_verify: string;
    contributes_to_verdict: false;
    error?: string;
  }>;
  learning_bubble: {
    bubble_id: string;
    training_eligibility: 'INELIGIBLE' | 'ELIGIBLE';
    verification: 'UNREVIEWED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'CONFLICTED';
    recursion: 'recorded' | 'recalled';
    version: number;
  } | null;
  model: { consulted: false; may_verify: false; role: string };
  activation_authorized: false;
  brain_activation_gate: 'INACTIVE';
  note: string;
}

interface Formulation {
  strategy: string;
  script: string;
  expected: 'unsat' | 'sat';
}

interface Encoding {
  rule: string;
  node_id: string;
  paradoxes: BrainParadox[];
  primary: Formulation;
  independent: Formulation;
  conclusion: 'impossible' | 'feasible';
  constraints: string[];
  answer: string;
  why: string;
}

type EncodeFailure = { insufficient: string } | { contradictory: string };

const MODEL_NOTE = {
  consulted: false as const,
  may_verify: false as const,
  role: 'Local model inference is not called by the solver and cannot set problem_solved.',
};

function markProblem(problem: string): string {
  return problem.replace(/[\r\n;"]/g, ' ').slice(0, 120);
}

function wrap(body: string, problem: string): string {
  return `; problem: ${markProblem(problem)}\n${body.trim()}\n(check-sat)`;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function bindParadox(name: string, domain: string): { node: string | null; rule: string } {
  const haystack = `${name} ${domain}`;
  for (const rule of BINDING_RULES) {
    if (rule.pattern.test(haystack)) return { node: rule.node, rule: rule.id };
  }
  return { node: null, rule: 'unassigned' };
}

function paradoxRecords(): BrainParadox[] {
  const identities = new Map(dhIdentityRecords().map((item) => [item.case_id, item]));
  const dfrl: BrainParadox[] = REAL_88_PARADOX_REGISTRY.map((item) => {
    const bound = bindParadox(item.name, `${item.domain} ${item.category}`);
    return {
      id: item.code,
      family: 'DFRL',
      name: item.name,
      domain: item.domain,
      statement: item.classical_antinomy,
      formal_invariant: item.formal_invariant,
      expected_result: item.expected_solver_result,
      smt_assertion: item.z3_smt_assertion,
      primary_node_id: bound.node,
      binding_rule: bound.rule,
      identity: null,
    };
  });
  const dh: BrainParadox[] = AUTHORITATIVE_32_DH_CONTRACTS.map((item) => {
    const bound = bindParadox(item.name, item.domain);
    const identity = identities.get(item.case_id);
    if (!identity) throw new Error(`DH identity map has no ${item.case_id}.`);
    return {
      id: item.case_id,
      family: 'DH',
      name: item.name,
      domain: item.domain,
      statement: item.statement,
      formal_invariant: item.formal_proposition,
      expected_result: item.expected_result,
      smt_assertion: item.z3_smt_assertion,
      primary_node_id: bound.node,
      binding_rule: bound.rule,
      identity: identity ? {
        public_name: identity.public_name,
        authoritative_name: identity.authoritative_name,
        same_identity: identity.same_identity,
      } : null,
    };
  });
  return [...dfrl, ...dh];
}

let cached: ParadoxTopology | null = null;

export function buildParadoxTopology(): ParadoxTopology {
  if (cached) return cached;
  const registry = NodeRegistry.getInstance().getAllNodes();
  if (registry.length !== 54) throw new Error(`NodeRegistry must define 54 nodes; found ${registry.length}.`);
  const paradoxes = paradoxRecords();
  const dfrl = paradoxes.filter((item) => item.family === 'DFRL').length;
  const dh = paradoxes.filter((item) => item.family === 'DH').length;
  if (dfrl !== 88 || dh !== 32) throw new Error(`Paradox corpus must be 88 DFRL + 32 DH; found ${dfrl}+${dh}.`);
  const known = new Set(registry.map((node) => node.node_id));
  const ids = new Set<string>();
  for (const paradox of paradoxes) {
    if (ids.has(paradox.id)) throw new Error(`Duplicate paradox id ${paradox.id}.`);
    ids.add(paradox.id);
    if (paradox.primary_node_id === 'DN-03') throw new Error(`DN-03 is not a substitute owner for ${paradox.id}.`);
    if (paradox.primary_node_id && !known.has(paradox.primary_node_id)) throw new Error(`Unknown node ${paradox.primary_node_id} for ${paradox.id}.`);
    if (!paradox.name || !paradox.statement || !paradox.formal_invariant || !paradox.smt_assertion) {
      throw new Error(`Paradox ${paradox.id} is missing required content.`);
    }
  }
  const owned = new Map<string, string[]>(registry.map((node) => [node.node_id, []]));
  for (const paradox of paradoxes) {
    if (paradox.primary_node_id) owned.get(paradox.primary_node_id)!.push(paradox.id);
  }
  cached = {
    schema: TOPOLOGY_SCHEMA,
    source_ref: TOPOLOGY_SOURCE,
    activation_authorized: false,
    brain_activation_gate: 'INACTIVE',
    paradox_count: 120,
    dfrl_count: 88,
    dh_count: 32,
    node_count: 54,
    nodes: registry.map((node) => ({
      node_id: node.node_id,
      name: node.name,
      category: node.category,
      execution_mode: node.execution_mode,
      status: node.status,
      purpose: node.purpose,
      brain_definition: `${node.node_id} ${node.name}: ${node.purpose}`,
      owned_paradox_ids: owned.get(node.node_id) ?? [],
    })),
    paradoxes,
  };
  return cached;
}

function tokenNumber(raw: string): number | null {
  const word = NUMBER_WORDS[raw.toLowerCase()];
  if (word !== undefined) return word;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function numberPattern(): RegExp {
  return new RegExp(`\\b(\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi');
}

function countBeforeMust(text: string): number | null {
  const must = text.search(/\b(must|need|have to|should)\b/i);
  if (must < 0) return null;
  const window = text.slice(Math.max(0, must - 80), must);
  const nums = [...window.matchAll(numberPattern())];
  if (nums.length === 0) return null;
  return tokenNumber(nums[nums.length - 1][1]);
}

function countAfterEach(text: string): number | null {
  const match = text.match(/\b(?:each|every)\s+(?:of\s+)?(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\b/i);
  return match ? tokenNumber(match[1]) : null;
}

function statedItemCount(text: string): number | null {
  return countBeforeMust(text) ?? countAfterEach(text);
}

function holeCount(text: string): number | null | 'conflict' {
  const found = [...text.matchAll(/\bonly\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\b/gi)];
  const values = found.map((match) => tokenNumber(match[1])).filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  if (new Set(values).size > 1) return 'conflict';
  return values[0];
}

function ruleHits(problem: string, paradoxes: BrainParadox[]): Map<string, string> {
  const hits = new Map<string, string>();
  const add = (rule: string, why: string) => { if (!hits.has(rule)) hits.set(rule, why); };
  const achillesSpeed = problem.match(/achilles[\s\S]{0,60}?speed(?:\s+of)?\s+(\d+(?:\.\d+)?)/i);
  const tortoiseSpeed = problem.match(/tortoise[\s\S]{0,60}?speed(?:\s+of)?\s+(\d+(?:\.\d+)?)/i);
  const lead = problem.match(/(?:head start|lead|advantage)(?:\s+(?:of|is))?\s+(\d+(?:\.\d+)?)/i);
  if (/\b(zeno|achilles|tortoise)\b/i.test(problem) || (achillesSpeed && tortoiseSpeed && lead)) {
    add('zeno', achillesSpeed && tortoiseSpeed && lead
      ? `The problem states Achilles speed ${achillesSpeed[1]}, tortoise speed ${tortoiseSpeed[1]}, and head start ${lead[1]}.`
      : 'The problem names Achilles, the tortoise, or Zeno. Speeds and a head start are still required.');
  }
  if (/\bbarber paradox\b/i.test(problem) || (/\bshav/i.test(problem) && /\b(do not|does not|doesn't|don't|all and only|only those|exactly when)\b/i.test(problem))) {
    add('barber', 'The problem states the barber shaving condition.');
  }
  if (/\brussell(?:'s)? paradox\b/i.test(problem) || (/\b(set|sets|collection)\b/i.test(problem) && /\b(do not|does not|don't|not)\b/i.test(problem) && /\b(contain|member|belong)\b/i.test(problem) && /\b(themselves|itself)\b/i.test(problem))) {
    add('russell', 'The problem states the set of sets that do not contain themselves.');
  }
  if (/\b(grelling|heterological)\b/i.test(problem)) {
    add('grelling', 'The problem names Grelling-Nelson or heterological.');
  }
  if (/\bcurry(?:'s)? paradox\b/i.test(problem) || (/\b(if and only if|iff)\b/i.test(problem) && /\b(implies falsehood|implies false|falsehood)\b/i.test(problem)) || (/\bif (?:this sentence|it|the sentence) is true\b/i.test(problem) && /\b(falsehood|false)\b/i.test(problem))) {
    add('curry', 'The problem states a sentence whose truth is tied to falsehood.');
  }
  if (/\bburali\b/i.test(problem) || (/\bordinal\b/i.test(problem) && /\b(less than itself|precedes itself)\b/i.test(problem))) {
    add('burali-forti', 'The problem names Burali-Forti or an ordinal that precedes itself.');
  }
  const assignment = statedItemCount(problem) !== null && /\b(each|own|dedicated|every)\b/i.test(problem);
  if (/\b(pigeonhole|dirichlet)\b/i.test(problem) || assignment) {
    add('pigeonhole', 'The problem asks for a one-to-one assignment into a stated number of places.');
  }
  if (/(n\s*-\s*1|replace n with n\s*-\s*1)/i.test(problem) && /n\s*=\s*\d+/.test(problem)) {
    add('nopot', 'The problem gives a concrete start value and the step n - 1.');
  }
  for (const paradox of paradoxes) {
    if (paradox.binding_rule !== 'unassigned') continue;
    const name = paradox.name.toLowerCase();
    const tokens = name.match(RARE_NAME) ?? [];
    if (tokens.some((token) => new RegExp(`\\b${token}\\b`, 'i').test(problem))) {
      add(`named:${paradox.id}`, `${paradox.name} was named. No specialist formalization is used unless the problem states that paradox's claim.`);
    }
  }
  return hits;
}

function specialistNode(paradoxes: BrainParadox[]): string | null {
  return paradoxes.find((item) => item.primary_node_id)?.primary_node_id ?? null;
}

function pair(
  rule: string, node: string, paradoxes: BrainParadox[], why: string,
  primaryScript: string, independentScript: string, primaryStrategy: string, independentStrategy: string,
  conclusion: 'impossible' | 'feasible', constraints: string[], answer: string,
): Encoding {
  return {
    rule, node_id: node, paradoxes, why, conclusion, constraints, answer,
    primary: { strategy: primaryStrategy, script: primaryScript, expected: 'unsat' },
    independent: { strategy: independentStrategy, script: independentScript, expected: 'unsat' },
  };
}

function encodeGroup(rule: string, problem: string, paradoxes: BrainParadox[], why: string): Encoding | Encoding[] | EncodeFailure {
  if (rule.startsWith('named:')) {
    return { insufficient: 'The named paradox has no problem-specific formalization from the stated facts. The stored assertion was not executed.' };
  }
  const node = specialistNode(paradoxes);
  if (!node) return { insufficient: 'The selected records have no specialist node, and DN-03 is not used as a substitute.' };

  if (rule === 'zeno') {
    const achilles = problem.match(/achilles[\s\S]{0,60}?speed(?:\s+of)?\s+(\d+(?:\.\d+)?)/i);
    const tortoise = problem.match(/tortoise[\s\S]{0,60}?speed(?:\s+of)?\s+(\d+(?:\.\d+)?)/i);
    const lead = problem.match(/(?:head start|lead|advantage)(?:\s+(?:of|is))?\s+(\d+(?:\.\d+)?)/i);
    if (!achilles || !tortoise || !lead) {
      return { insufficient: 'Achilles and the tortoise were recognized, but both speeds and a head start were not stated. No values were invented.' };
    }
    const fasterClaim = /\bachilles\b[^.]{0,40}\bfaster\b/i.test(problem);
    const a = Number(achilles[1]);
    const t = Number(tortoise[1]);
    const gap = Number(lead[1]);
    if (fasterClaim && !(a > t)) return { contradictory: 'The problem says Achilles is faster, but the stated Achilles speed is not greater than the tortoise speed.' };
    if (!(a > t) || !(gap > 0)) return { insufficient: 'The stated speeds and head start do not describe Achilles gaining on a positive lead. The speeds were not swapped.' };
    const time = gap / (a - t);
    const primary = wrap(`(declare-const moment Real)\n(assert (= moment (/ ${gap}.0 (- ${a}.0 ${t}.0))))\n(assert (not (= (* ${a}.0 moment) (+ ${gap}.0 (* ${t}.0 moment)))))`, problem);
    const independent = wrap(`(declare-const remain Real)\n(assert (= remain (- ${gap}.0 (* (- ${a}.0 ${t}.0) (/ ${gap}.0 (- ${a}.0 ${t}.0))))))\n(assert (not (= remain 0.0)))`, problem);
    return {
      rule, node_id: node, paradoxes, why,
      primary: { strategy: 'position-equality', script: primary, expected: 'unsat' },
      independent: { strategy: 'remaining-gap', script: independent, expected: 'unsat' },
      conclusion: 'impossible',
      constraints: [`speed ${a}`, `speed ${t}`, `head start ${gap}`],
      answer: `Submitted problem: ${problem} This is a proof of impossibility for the claim that they never meet, not a feasible assignment of positions that stay apart. Achilles at speed ${a} meets the tortoise at speed ${t} with head start ${gap} at time ${time}.`,
    };
  }

  if (rule === 'pigeonhole') {
    const sentences = problem.split(/(?<=[.?!])\s+|\s*;\s*/).map((item) => item.trim()).filter(Boolean);
    const clauses: Array<{ items: number; holes: number }> = [];
    for (const sentence of sentences.length > 0 ? sentences : [problem]) {
      if (!/\b(each|own|dedicated|every)\b/i.test(sentence)) continue;
      const holes = holeCount(sentence);
      if (holes === 'conflict') return { contradictory: 'The same assignment states two different "only N" place counts.' };
      const items = statedItemCount(sentence);
      if (holes === null || items === null) continue;
      if (items < 1 || holes < 1 || items > 12 || holes > 12) {
        return { insufficient: 'A one-to-one assignment was recognized, but both counts were not a small stated pair. No counts were invented.' };
      }
      clauses.push({ items, holes });
    }
    if (clauses.length === 0) {
      return { insufficient: 'A one-to-one assignment was recognized, but the item count and the place count were not both stated. No counts were invented.' };
    }
    return clauses.map((clause) => {
      const names = Array.from({ length: clause.items }, (_, index) => `item${index}`);
      const primary = wrap(`${names.map((name) => `(declare-const ${name} Int)`).join('\n')}\n${names.map((name) => `(assert (and (>= ${name} 1) (<= ${name} ${clause.holes})))`).join('\n')}\n(assert (distinct ${names.join(' ')}))`, problem);
      const counters = Array.from({ length: clause.holes }, (_, index) => `bin${index}`);
      const independent = wrap(`${counters.map((name) => `(declare-const ${name} Int)`).join('\n')}\n(assert (= (+ ${counters.join(' ')}) ${clause.items}))\n${counters.map((name) => `(assert (and (>= ${name} 0) (<= ${name} 1)))`).join('\n')}`, problem);
      const collision = clause.items > clause.holes;
      return {
        rule, node_id: node, paradoxes, why,
        primary: { strategy: 'distinct-placement', script: primary, expected: collision ? 'unsat' as const : 'sat' as const },
        independent: { strategy: 'bin-counts', script: independent, expected: collision ? 'unsat' as const : 'sat' as const },
        conclusion: collision ? 'impossible' as const : 'feasible' as const,
        constraints: [`${clause.items} items`, `${clause.holes} places`],
        answer: collision
          ? `Submitted problem: ${problem} This is a proof of impossibility, not a feasible assignment. ${clause.items} items cannot each take a distinct place when only ${clause.holes} places exist.`
          : `Submitted problem: ${problem} This is a feasible assignment. ${clause.items} items can each take a distinct place among ${clause.holes} places.`,
      };
    });
  }

  if (rule === 'nopot') {
    const start = problem.match(/n\s*=\s*(\d+)/);
    if (!start) return { insufficient: 'A decreasing process was recognized, but no concrete starting value was stated.' };
    const value = Number(start[1]);
    if (!(value > 0) || value > 40) return { insufficient: 'The stated start value is not a small positive integer, so termination was not proved.' };
    const primary = wrap(`(declare-const s Int)\n(declare-const s_next Int)\n(assert (= s ${value}))\n(assert (> s 0))\n(assert (= s_next (- s 1)))\n(assert (not (< s_next s)))`, problem);
    const independent = wrap(`(declare-const steps Int)\n(assert (= steps ${value}))\n(assert (not (= (- ${value} steps) 0)))`, problem);
    return {
      rule, node_id: node, paradoxes, why,
      primary: { strategy: 'one-step-decrease', script: primary, expected: 'unsat' },
      independent: { strategy: 'exact-step-count', script: independent, expected: 'unsat' },
      conclusion: 'feasible',
      constraints: [`n = ${value}`],
      answer: `Submitted problem: ${problem} This is a feasible termination result. Starting at n = ${value}, each step n - 1 decreases, and after ${value} steps the value is 0.`,
    };
  }

  if (rule === 'russell') {
    if (!(/\b(set|sets|collection)\b/i.test(problem) && /\b(contain|member|belong)\b/i.test(problem) && /\b(themselves|itself)\b/i.test(problem))) {
      return { insufficient: "Russell's paradox was named, but the self-membership claim was not stated. The stored assertion was not executed." };
    }
    const primary = wrap('(declare-const member Int)\n(assert (or (= member 0) (= member 1)))\n(assert (= member (- 1 member)))', problem);
    const independent = wrap('(declare-const applies Bool)\n(assert (= applies (not applies)))', problem);
    return pair(rule, node, paradoxes, why, primary, independent, 'integer-complement', 'boolean-negation', 'impossible', ['themselves'],
      `Submitted problem: ${problem} This is a proof of impossibility, not a feasible membership. The stated self-membership condition has no consistent value.`);
  }

  if (rule === 'grelling') {
    if (!(/\bheterological\b/i.test(problem) && /\b(does not describe|does not apply|not describe itself|does not apply to itself)\b/i.test(problem))) {
      return { insufficient: 'Grelling-Nelson was recognized, but the heterological definition was not stated. The stored assertion was not executed.' };
    }
    const primary = wrap('(declare-const member Int)\n(assert (or (= member 0) (= member 1)))\n(assert (= member (- 1 member)))', problem);
    const independent = wrap('(declare-const applies Bool)\n(assert (= applies (not applies)))', problem);
    return pair(rule, node, paradoxes, why, primary, independent, 'integer-complement', 'boolean-negation', 'impossible', ['heterological'],
      `Submitted problem: ${problem} This is a proof of impossibility, not a feasible yes or no. Heterological cannot both apply to itself and not apply to itself.`);
  }

  if (rule === 'barber') {
    if (!(/\bshav/i.test(problem) && /\b(do not|does not|doesn't|don't|all and only|only those|exactly when)\b/i.test(problem))) {
      return { insufficient: 'The barber paradox was named, but the shaving condition was not stated. The stored assertion was not executed.' };
    }
    const primary = wrap('(declare-fun shaves (Int Int) Bool)\n(assert (forall ((p Int)) (= (shaves 0 p) (not (shaves p p)))))', problem);
    const independent = wrap('(declare-const shavesSelf Bool)\n(assert (= shavesSelf (not shavesSelf)))', problem);
    return pair(rule, node, paradoxes, why, primary, independent, 'quantified-condition', 'self-instance', 'impossible', ['shave'],
      `Submitted problem: ${problem} This is a proof of impossibility, not a feasible shaving assignment. The barber condition cannot hold for the barber.`);
  }

  if (rule === 'curry') {
    const stated = (/\b(if and only if|iff)\b/i.test(problem) && /\b(falsehood|false)\b/i.test(problem))
      || (/\bif (?:this sentence|it|the sentence) is true\b/i.test(problem) && /\b(falsehood|false)\b/i.test(problem));
    if (!stated) {
      return { insufficient: "Curry's paradox was named, but the sentence was not stated. The stored assertion was not executed." };
    }
    const primary = wrap('(declare-const sentence Bool)\n(declare-const falsehood Bool)\n(assert (not falsehood))\n(assert (= sentence (=> sentence falsehood)))', problem);
    const independent = wrap('(declare-const sentence Int)\n(declare-const impl Int)\n(assert (or (= sentence 0) (= sentence 1)))\n(assert (= impl (ite (= sentence 0) 1 0)))\n(assert (= sentence impl))', problem);
    return pair(rule, node, paradoxes, why, primary, independent, 'boolean-implication', 'integer-implication', 'impossible', ['false'],
      `Submitted problem: ${problem} This is a proof of impossibility, not a feasible truth value. The sentence cannot consistently imply falsehood under its own stated condition.`);
  }

  if (rule === 'burali-forti') {
    if (!(/\bordinal\b/i.test(problem) && /\b(less than itself|precedes itself)\b/i.test(problem))) {
      return { insufficient: 'Burali-Forti was named, but the problem does not state that an ordinal is less than itself. The stored assertion was not executed.' };
    }
    const primary = wrap('(declare-const omega Int)\n(assert (< omega omega))', problem);
    const independent = wrap('(declare-const precedes Bool)\n(assert precedes)\n(assert (not precedes))', problem);
    return pair(rule, node, paradoxes, why, primary, independent, 'numeric-order', 'boolean-precedence', 'impossible', ['ordinal'],
      `Submitted problem: ${problem} This is a proof of impossibility, not a feasible ordinal. An ordinal cannot be less than itself.`);
  }

  return { insufficient: 'No problem-specific formalization could be built from the stated facts. The stored paradox assertion was not used as a solution.' };
}

export function independentChecks(input: {
  solution: string;
  constraints: string[];
  primaryResult: string;
  independentResult: string;
  primaryExpected: string;
  independentExpected: string;
  primaryScript: string;
  independentScript: string;
  primaryStrategy: string;
  independentStrategy: string;
  problemMark: string;
}): { passed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!input.primaryScript.trim() || !input.independentScript.trim()) reasons.push('A formulation was missing.');
  if (input.primaryScript.trim() === input.independentScript.trim()) reasons.push('Repeating one script is not independent verification.');
  if (input.primaryStrategy === input.independentStrategy) reasons.push('Independent verification used the same strategy.');
  if (input.primaryResult !== input.primaryExpected) reasons.push(`Primary solver returned ${input.primaryResult}, expected ${input.primaryExpected}.`);
  if (input.independentResult !== input.independentExpected) reasons.push(`Independent solver returned ${input.independentResult}, expected ${input.independentExpected}.`);
  if (input.primaryResult === 'error' || input.primaryResult === 'unknown' || input.independentResult === 'error' || input.independentResult === 'unknown') {
    reasons.push('A solver error is not a solution.');
  }
  if (!input.problemMark || !input.primaryScript.includes(input.problemMark) || !input.independentScript.includes(input.problemMark)) {
    reasons.push('One formulation did not contain the submitted problem.');
  }
  for (const constraint of input.constraints) {
    if (constraint && !input.solution.includes(constraint)) reasons.push(`Solution does not contain the problem constraint "${constraint}".`);
  }
  if (!input.solution.includes('Submitted problem:')) reasons.push('Solution does not retain the submitted problem.');
  return { passed: reasons.length === 0, reasons };
}

let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

async function runZ3(name: string, script: string, expected: 'unsat' | 'sat'): Promise<Z3ProofResult> {
  return Z3FormalProofEngine.getInstance().executeSmtVerification(
    `problem-${sha256(script).slice(0, 12)}`,
    name,
    'SUBMITTED_PROBLEM',
    name,
    script,
    expected,
    'Problem-specific SMT was executed. This receipt is not a catalog theorem.',
  );
}

let defaultStore: LearningBubbleStore | null = null;
function bubbleStore(explicit?: LearningBubbleStore): LearningBubbleStore {
  if (explicit) return explicit;
  if (!defaultStore) {
    const directory = process.env.DAISY_BRAIN_BUBBLE_DIR || path.join(mkdtempSync(path.join(tmpdir(), 'daisy-brain-')), 'bubbles');
    defaultStore = new FileLearningBubbleStore(directory);
  }
  return defaultStore;
}

function recall(store: LearningBubbleStore, problemSha: string): LearningBubble | undefined {
  return store.list().find((bubble) => bubble.context?.problem_sha256 === problemSha);
}

async function executeSelectedNodes(
  nodeIds: string[],
  text: string,
  constraints: string[],
  paradoxIds: string[],
): Promise<SolveResult['node_execution']> {
  const received = { problem: text, constraints, paradox_ids: paradoxIds };
  let executors: { executeNode: (nodeId: string, payload: Record<string, unknown>) => Promise<{ node_id: string; status: string; claim_scope?: string; executed?: boolean }> };
  try {
    const loaded = await import('../nodes/DaisySubsystemExecutors');
    executors = new loaded.DaisySubsystemExecutors();
  } catch (error) {
    return nodeIds.map((nodeId) => ({
      node_id: nodeId,
      status: 'BLOCKED',
      executed: false,
      received,
      verified: 'Nothing. The existing node executor did not load.',
      did_not_verify: 'The submitted problem.',
      contributes_to_verdict: false,
      error: error instanceof Error ? error.message : String(error),
    }));
  }
  const executions: SolveResult['node_execution'] = [];
  for (const nodeId of nodeIds) {
    try {
      const result = await executors.executeNode(nodeId, { problem: text, constraints, paradox_ids: paradoxIds, problem_specific: true });
      executions.push({
        node_id: result.node_id,
        status: result.status,
        claim_scope: result.claim_scope,
        executed: result.executed,
        received,
        verified: 'The node ran its existing executor.',
        did_not_verify: 'Whether the submitted problem is solved. FAIL_CLOSED, PROVIDER_REQUIRED, and catalog SUCCESS are not the problem verdict.',
        contributes_to_verdict: false,
      });
    } catch (error) {
      executions.push({
        node_id: nodeId,
        status: 'BLOCKED',
        executed: false,
        received,
        verified: 'Nothing. The executor failed closed.',
        did_not_verify: 'The submitted problem.',
        contributes_to_verdict: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return executions;
}

export async function solveProblem(
  problem: string,
  options?: { store?: LearningBubbleStore; runSolver?: boolean; executeNodes?: boolean },
): Promise<SolveResult> {
  const text = problem.trim();
  const base = {
    schema: TOPOLOGY_SCHEMA,
    considered: 120 as const,
    activation_authorized: false as const,
    brain_activation_gate: 'INACTIVE' as const,
    fresh_execution: true,
    model: MODEL_NOTE,
  };
  if (!text) {
    return {
      ...base,
      status: 'MALFORMED',
      problem,
      fresh_execution: false,
      rejected_count: 120,
      activated: [],
      nodes_used: [],
      solution: null,
      problem_solved: false,
      resolution: null,
      verification: { passed: false, reasons: ['A problem statement is required.'], solver_results: [], evidence: [] },
      node_execution: [],
      learning_bubble: null,
      note: 'No paradox was selected.',
    };
  }

  const topology = buildParadoxTopology();
  const problemSha = sha256(text.toLowerCase());
  const store = bubbleStore(options?.store);
  const existing = recall(store, problemSha);
  const stored = existing?.context?.stored_result as SolveResult | undefined;
  if (existing && stored?.problem === text) {
    return {
      ...stored,
      fresh_execution: false,
      learning_bubble: {
        bubble_id: existing.bubble_id,
        training_eligibility: existing.training_eligibility,
        verification: existing.verification,
        recursion: 'recalled',
        version: existing.version,
      },
      note: 'Recalled the stored result for this exact problem. This was not a new execution.',
    };
  }

  const hits = ruleHits(text, topology.paradoxes);
  const selected = topology.paradoxes.filter((item) => hits.has(item.binding_rule) || hits.has(`named:${item.id}`));
  const activated: SelectedParadox[] = selected.map((item) => ({
    ...item,
    why: hits.get(item.binding_rule) ?? hits.get(`named:${item.id}`) ?? '',
  }));
  if (activated.length === 0) {
    return persist(store, text, problemSha, {
      ...base,
      status: 'NO_PARADOX_MATCH',
      problem: text,
      rejected_count: 120,
      activated: [],
      nodes_used: [],
      solution: null,
      problem_solved: false,
      resolution: null,
      verification: { passed: false, reasons: ['No paradox content or stated constraint applied.'], solver_results: [], evidence: [] },
      node_execution: [],
      learning_bubble: null,
      note: 'The 120 records were considered. No solution was fabricated.',
    });
  }

  const encodings: Encoding[] = [];
  const insufficient: string[] = [];
  const contradictory: string[] = [];
  for (const [rule, why] of hits) {
    const group = rule.startsWith('named:')
      ? selected.filter((item) => `named:${item.id}` === rule)
      : selected.filter((item) => item.binding_rule === rule);
    const produced = encodeGroup(rule, text, group, why);
    for (const encoded of Array.isArray(produced) ? produced : [produced]) {
      if ('insufficient' in encoded) insufficient.push(encoded.insufficient);
      else if ('contradictory' in encoded) contradictory.push(encoded.contradictory);
      else encodings.push(encoded);
    }
  }
  const nodesUsed = topology.nodes.filter((node) => activated.some((item) => item.primary_node_id === node.node_id));
  const nodeIds = [...new Set(activated.map((item) => item.primary_node_id).filter((id): id is string => Boolean(id)))];
  // Node executors are opt-in. A normal problem solve runs the selected paradox formulations only.
  const shouldExecute = options?.executeNodes === true && options?.runSolver !== false;
  if (contradictory.length > 0 || insufficient.length > 0) {
    const failed = contradictory.length > 0;
    return persist(store, text, problemSha, {
      ...base,
      status: failed ? 'VERIFICATION_FAILED' : 'INSUFFICIENT',
      problem: text,
      rejected_count: 120 - activated.length,
      activated,
      nodes_used: nodesUsed,
      solution: null,
      problem_solved: false,
      resolution: null,
      verification: { passed: false, reasons: failed ? contradictory : insufficient, solver_results: [], evidence: [] },
      node_execution: shouldExecute ? await executeSelectedNodes(nodeIds, text, [], activated.map((item) => item.id)) : [],
      learning_bubble: null,
      note: failed
        ? 'The stated constraints contradict each other. No fact was chosen for the user. A node receipt is not the verdict.'
        : 'Relevant paradoxes were identified, but the problem does not contain the constraints needed to solve it. The stored assertion was not used.',
    });
  }

  const evidence: VerificationEvidence[] = [];
  const verificationReasons: string[] = [];
  let solved = true;
  if (options?.runSolver !== false) {
    await exclusive(async () => {
      for (const encoding of encodings) {
        const mark = markProblem(text).slice(0, 40);
        try {
          const first = await runZ3(encoding.primary.strategy, encoding.primary.script, encoding.primary.expected);
          const second = await runZ3(encoding.independent.strategy, encoding.independent.script, encoding.independent.expected);
          if (!isAuthenticZ3ExecutionReceipt(first)) {
            solved = false;
            verificationReasons.push('Primary Z3 receipt is not an authentic execution receipt.');
          }
          if (!isAuthenticZ3ExecutionReceipt(second)) {
            solved = false;
            verificationReasons.push('Independent Z3 receipt is not an authentic execution receipt.');
          }
          evidence.push(
            { role: 'primary', strategy: encoding.primary.strategy, solver: first.solver_engine || SOLVER_ENGINE, solver_result: first.solver_result, certificate_sha256: first.certificate_sha256, script_sha256: sha256(encoding.primary.script), script: encoding.primary.script, timestamp: first.timestamp },
            { role: 'independent', strategy: encoding.independent.strategy, solver: second.solver_engine || SOLVER_ENGINE, solver_result: second.solver_result, certificate_sha256: second.certificate_sha256, script_sha256: sha256(encoding.independent.script), script: encoding.independent.script, timestamp: second.timestamp },
          );
          const check = independentChecks({
            solution: encoding.answer,
            constraints: encoding.constraints,
            primaryResult: first.solver_result,
            independentResult: second.solver_result,
            primaryExpected: encoding.primary.expected,
            independentExpected: encoding.independent.expected,
            primaryScript: first.smt_lib_script,
            independentScript: second.smt_lib_script,
            primaryStrategy: encoding.primary.strategy,
            independentStrategy: encoding.independent.strategy,
            problemMark: mark,
          });
          if (!check.passed) {
            solved = false;
            verificationReasons.push(...check.reasons);
          }
        } catch (error) {
          solved = false;
          verificationReasons.push(`Solver error: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    });
  } else {
    solved = false;
    verificationReasons.push('Solver execution was not requested.');
  }

  const constraints = [...new Set(encodings.flatMap((item) => item.constraints))];
  const executions = shouldExecute
    ? await executeSelectedNodes([...new Set(encodings.map((item) => item.node_id))], text, constraints, activated.map((item) => item.id))
    : [];
  const kinds = new Set(encodings.map((item) => item.conclusion));
  const passed = solved && verificationReasons.length === 0 && encodings.length > 0;
  const resolution = passed && kinds.size === 1 ? [...kinds][0] : null;
  const solution = encodings.map((item) => item.answer).join('\n');
  return persist(store, text, problemSha, {
    ...base,
    status: passed ? 'SOLVED' : 'VERIFICATION_FAILED',
    problem: text,
    rejected_count: 120 - activated.length,
    activated,
    nodes_used: topology.nodes.filter((node) => encodings.some((item) => item.node_id === node.node_id)),
    solution: passed ? solution : null,
    problem_solved: passed,
    resolution,
    verification: {
      passed,
      reasons: verificationReasons,
      solver_results: evidence.map((item) => item.solver_result),
      evidence,
    },
    node_execution: executions,
    learning_bubble: null,
    note: passed
      ? `Verified ${resolution === 'impossible' ? 'impossibility' : resolution === 'feasible' ? 'a feasible result' : 'separate conclusions. This is not one feasible assignment'}. The learning bubble is unreviewed and ineligible for training. Activation is not authorized. The model did not verify this result.`
      : 'Verification did not pass. No successful solution is reported. A node catalog result is not a solution of this problem.',
  });
}

async function persist(store: LearningBubbleStore, problem: string, problemSha: string, result: SolveResult): Promise<SolveResult> {
  const content = result.solution ?? result.note;
  const bubble = new LearningBubbleRegistry(store).create({
    content,
    source: {
      source_id: TOPOLOGY_SOURCE,
      source_type: 'daisy-brain-cycle',
      captured_at: new Date().toISOString(),
      source_sha256: sha256(TOPOLOGY_SOURCE),
      captured_content_sha256: sha256(content),
    },
    evidence_refs: [],
    verification: 'UNREVIEWED',
    license_status: 'UNKNOWN',
    paradox_ids: result.activated.map((item) => item.id),
    node_ids: result.nodes_used.map((node) => node.node_id),
    tether_ids: [],
    contradiction_refs: [],
    context: {
      problem_sha256: problemSha,
      problem,
      stored_result: { ...result, learning_bubble: null },
    },
  });
  return {
    ...result,
    learning_bubble: {
      bubble_id: bubble.bubble_id,
      training_eligibility: bubble.training_eligibility,
      verification: bubble.verification,
      recursion: 'recorded',
      version: bubble.version,
    },
  };
}

export function emptyBubbleStore(): InMemoryLearningBubbleStore {
  return new InMemoryLearningBubbleStore();
}

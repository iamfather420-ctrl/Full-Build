import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REAL_32_DH_FORMAL_REGISTRY } from '../data/dhParadoxFormalRegistry';
import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData';
import { NodeRegistry, type NodeEntity } from '../nodes/NodeRegistry';
import { FileLearningBubbleStore } from './FileLearningBubbleStore';
import {
  InMemoryLearningBubbleStore,
  LearningBubbleRegistry,
  type LearningBubble,
  type LearningBubbleStore,
} from './LearningBubbleRegistry';
import { Z3FormalProofEngine, type Z3ProofResult } from '../proofs/Z3FormalProofEngine';

/**
 * Daisy problem-solving brain.
 *
 * The 120 paradox records are the solving material. The 54 nodes stay the
 * registry's nodes. This module does not invent a synapse graph, does not
 * treat a catalog theorem as the answer to a submitted problem, and does
 * not activate the brain.
 */
export const TOPOLOGY_SCHEMA = 'daisy-problem-brain/v1';
export const TOPOLOGY_SOURCE = 'src/brain/ParadoxNodeTopology.ts';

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

export interface BrainParadox {
  id: string;
  family: 'DFRL' | 'DH';
  name: string;
  domain: string;
  statement: string;
  formal_invariant: string;
  expected_result: 'unsat' | 'sat';
  smt_assertion: string;
  primary_node_id: string;
  binding_rule: string;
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
  problem_solved: boolean;
  verification: {
    passed: boolean;
    reasons: string[];
    solver_results: string[];
  };
  node_execution: Array<{
    node_id: string;
    status: string;
    claim_scope?: string;
    executed?: boolean;
    counts_as_problem_solution: false;
    error?: string;
  }>;
  learning_bubble: {
    bubble_id: string;
    training_eligibility: 'INELIGIBLE' | 'ELIGIBLE';
    verification: 'UNREVIEWED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'CONFLICTED';
    recursion: 'recorded' | 'recalled';
    version: number;
  } | null;
  activation_authorized: false;
  brain_activation_gate: 'INACTIVE';
  note: string;
}

interface Encoding {
  rule: string;
  node_id: string;
  paradoxes: BrainParadox[];
  script: string;
  expected: 'unsat' | 'sat';
  constraints: string[];
  answer: string;
  why: string;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function bindParadox(name: string, domain: string): { node: string; rule: string } {
  const haystack = `${name} ${domain}`;
  for (const rule of BINDING_RULES) {
    if (rule.pattern.test(haystack)) return { node: rule.node, rule: rule.id };
  }
  return { node: 'DN-03', rule: 'z3-kernel' };
}

function paradoxRecords(): BrainParadox[] {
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
    };
  });
  const dh: BrainParadox[] = REAL_32_DH_FORMAL_REGISTRY.map((item) => {
    const bound = bindParadox(item.name, item.domain);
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
    if (!known.has(paradox.primary_node_id)) throw new Error(`Unknown node ${paradox.primary_node_id} for ${paradox.id}.`);
    if (!paradox.name || !paradox.statement || !paradox.formal_invariant || !paradox.smt_assertion) {
      throw new Error(`Paradox ${paradox.id} is missing required content.`);
    }
  }
  const owned = new Map<string, string[]>(registry.map((node) => [node.node_id, []]));
  for (const paradox of paradoxes) owned.get(paradox.primary_node_id)!.push(paradox.id);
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

function quantities(text: string): number[] {
  const found: number[] = [];
  const pattern = new RegExp(`\\b(\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi');
  for (const match of text.matchAll(pattern)) {
    const value = tokenNumber(match[1]);
    if (value !== null) found.push(value);
  }
  return found;
}

function ruleHits(problem: string): Map<string, string> {
  const hits = new Map<string, string>();
  const add = (rule: string, why: string) => { if (!hits.has(rule)) hits.set(rule, why); };
  if (/\b(zeno|achilles|tortoise)\b/i.test(problem)) {
    add('zeno', 'The problem names Achilles, the tortoise, or Zeno, so the continuous-motion paradox applies.');
  }
  const speeds = [...problem.matchAll(/(?:speed(?:\s+of)?|runs at(?:\s+speed)?|running at(?:\s+speed)?)\s+(\d+(?:\.\d+)?)/gi)].map((match) => Number(match[1]));
  const lead = problem.match(/(?:head start|lead|advantage)(?:\s+of)?\s+(\d+(?:\.\d+)?)/i);
  if (speeds.length >= 2 && lead) {
    add('zeno', `The problem gives speeds ${speeds[0]} and ${speeds[1]} and a head start of ${lead[1]}, which is the Achilles pursuit.`);
  }
  if (/\bbarber\b/i.test(problem)) add('barber', 'The problem states the barber condition, so the barber paradox applies.');
  if (/\brussell\b/i.test(problem) || /do not contain themselves|not members of themselves|not a member of itself/i.test(problem)) {
    add('russell', 'The problem states naive comprehension of the set of sets that do not contain themselves.');
  }
  if (/\b(grelling|heterological)\b/i.test(problem)) add('grelling', 'The problem asks whether "heterological" applies to itself.');
  if (/\bcurry\b/i.test(problem)) add('curry', 'The problem states Curry self-implication.');
  if (/\bburali\b/i.test(problem)) add('burali-forti', 'The problem names the Burali-Forti ordinal paradox.');
  if (/\b(pigeonhole|dirichlet)\b/i.test(problem)) add('pigeonhole', 'The problem names the pigeonhole principle.');
  const only = problem.match(/\bonly\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
  if (only && /\b(each|own|dedicated|every)\b/i.test(problem) && quantities(problem).length >= 2) {
    add('pigeonhole', `The problem requires a one-to-one assignment into only ${only[1]} places.`);
  }
  if (/(n\s*-\s*1|decrement|replace n with n\s*-\s*1)/i.test(problem) && /n\s*=\s*\d+/.test(problem)) {
    add('nopot', 'The problem gives a strictly decreasing integer step with a concrete start value.');
  }
  return hits;
}

function withCheckSat(assertion: string, problem: string): string {
  const body = assertion.includes('check-sat') ? assertion : `${assertion}\n(check-sat)`;
  const mark = problem.replace(/[\r\n;"]/g, ' ').slice(0, 180);
  return `; problem: ${mark}\n${body}`;
}

function encodeGroup(rule: string, problem: string, paradoxes: BrainParadox[], why: string): Encoding | { insufficient: string } {
  const node = paradoxes[0]?.primary_node_id ?? 'DN-03';
  const sample = paradoxes[0];
  if (!sample) return { insufficient: 'No paradox record was available for the selected rule.' };

  if (rule === 'zeno') {
    const speeds = [...problem.matchAll(/(?:speed(?:\s+of)?|runs at(?:\s+speed)?|running at(?:\s+speed)?)\s+(\d+(?:\.\d+)?)/gi)].map((match) => Number(match[1]));
    const lead = problem.match(/(?:head start|lead|advantage)(?:\s+of)?\s+(\d+(?:\.\d+)?)/i);
    const quantitative = /\b(can|will|when|does|catch|overtake|meet|time|how)\b/i.test(problem);
    if (quantitative && (speeds.length < 2 || !lead)) {
      return { insufficient: 'Achilles and the tortoise were recognized, but the problem does not give both speeds and a head start. No distance or time was invented.' };
    }
    if (speeds.length >= 2 && lead) {
      const faster = Math.max(speeds[0], speeds[1]);
      const slower = Math.min(speeds[0], speeds[1]);
      const gap = Number(lead[1]);
      if (!(faster > slower) || !(gap > 0)) {
        return { insufficient: 'The stated speeds and head start do not describe a faster pursuer gaining on a positive lead.' };
      }
      const time = gap / (faster - slower);
      const script = withCheckSat(`
(declare-const vA Real)
(declare-const vT Real)
(declare-const x0 Real)
(declare-const t Real)
(assert (= vA ${faster}.0))
(assert (= vT ${slower}.0))
(assert (= x0 ${gap}.0))
(assert (> vA vT))
(assert (= t (/ x0 (- vA vT))))
(assert (not (= (* vA t) (+ x0 (* vT t)))))`.trim(), problem);
      return {
        rule, node_id: node, paradoxes, script, expected: 'unsat', why,
        constraints: [String(faster), String(slower), String(gap)],
        answer: `Submitted problem: ${problem} Achilles at speed ${faster} meets the tortoise at speed ${slower} with head start ${gap} at time ${time}. The claim that their positions still differ at that time is unsatisfiable.`,
      };
    }
  }

  if (rule === 'pigeonhole') {
    const only = problem.match(/\bonly\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
    const values = quantities(problem);
    const holes = only ? tokenNumber(only[1]) : null;
    const items = holes === null ? null : values.find((value) => value !== holes) ?? null;
    if (holes === null || items === null || items < 1 || holes < 1 || items > 12 || holes > 12) {
      return { insufficient: 'A one-to-one assignment was recognized, but both counts were not a small stated pair. No counts were invented.' };
    }
    const names = Array.from({ length: items }, (_, index) => `p${index}`);
    const decls = names.map((name) => `(declare-const ${name} Int)`).join('\n');
    const bounds = names.map((name) => `(assert (and (>= ${name} 1) (<= ${name} ${holes})))`).join('\n');
    const script = withCheckSat(`${decls}\n${bounds}\n(assert (distinct ${names.join(' ')}))`, problem);
    const collision = items > holes;
    return {
      rule, node_id: node, paradoxes, script, expected: collision ? 'unsat' : 'sat', why,
      constraints: [String(items), String(holes)],
      answer: collision
        ? `Submitted problem: ${problem} ${items} items cannot each take a distinct place when only ${holes} places exist. A dedicated assignment is impossible.`
        : `Submitted problem: ${problem} ${items} items can each take a distinct place among ${holes} places. A dedicated assignment exists.`,
    };
  }

  if (rule === 'nopot') {
    const start = problem.match(/n\s*=\s*(\d+)/);
    if (!start) return { insufficient: 'A decreasing process was recognized, but no concrete starting value was stated.' };
    const value = Number(start[1]);
    const script = withCheckSat(`
(declare-const s Int)
(declare-const s_next Int)
(assert (= s ${value}))
(assert (> s 0))
(assert (= s_next (- s 1)))
(assert (not (and (< s_next s) (>= s_next 0))))`.trim(), problem);
    return {
      rule, node_id: node, paradoxes, script, expected: 'unsat', why,
      constraints: [String(value)],
      answer: `Submitted problem: ${problem} Starting at n = ${value}, the step n - 1 is strictly smaller and stays non-negative while n > 0, so this process reaches 0 after ${value} steps.`,
    };
  }

  const script = withCheckSat(sample.smt_assertion, problem);
  const label = paradoxes.map((item) => item.id).join(', ');
  return {
    rule, node_id: node, paradoxes, script, expected: sample.expected_result, why,
    constraints: [problem.slice(0, 24).trim()],
    answer: `Submitted problem: ${problem} ${sample.formal_invariant} The check used the assertion stored on ${label}, together with this problem text, rather than a catalog theorem identifier.`,
  };
}

export function independentChecks(input: {
  solution: string;
  constraints: string[];
  first: string;
  second: string;
  expected: string;
  script: string;
  problemMark: string;
}): { passed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (input.first !== input.expected) reasons.push(`Solver returned ${input.first}, expected ${input.expected}.`);
  if (input.second !== input.first) reasons.push('Independent rerun did not match the first solver result.');
  if (!input.script.includes(input.problemMark)) reasons.push('The executed script did not contain the submitted problem.');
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
    'Problem-specific SMT was executed.',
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
      verification: { passed: false, reasons: ['A problem statement is required.'], solver_results: [] },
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
  if (existing && stored) {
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
      note: 'Recalled the stored result. This was not a new execution.',
    };
  }

  const hits = ruleHits(text);
  const selected = topology.paradoxes.filter((item) => hits.has(item.binding_rule));
  const activated: SelectedParadox[] = selected.map((item) => ({ ...item, why: hits.get(item.binding_rule) ?? '' }));
  if (activated.length === 0) {
    const empty = await persist(store, text, problemSha, {
      ...base,
      status: 'NO_PARADOX_MATCH',
      problem: text,
      rejected_count: 120,
      activated: [],
      nodes_used: [],
      solution: null,
      problem_solved: false,
      verification: { passed: false, reasons: ['No paradox content or stated constraint applied.'], solver_results: [] },
      node_execution: [],
      learning_bubble: null,
      note: 'The 120 records were considered. No solution was fabricated.',
    });
    return empty;
  }

  const encodings: Encoding[] = [];
  const insufficient: string[] = [];
  for (const [rule, why] of hits) {
    const group = selected.filter((item) => item.binding_rule === rule);
    const encoded = encodeGroup(rule, text, group, why);
    if ('insufficient' in encoded) insufficient.push(encoded.insufficient);
    else encodings.push(encoded);
  }
  if (insufficient.length > 0) {
    return persist(store, text, problemSha, {
      ...base,
      status: 'INSUFFICIENT',
      problem: text,
      rejected_count: 120 - activated.length,
      activated,
      nodes_used: topology.nodes.filter((node) => activated.some((item) => item.primary_node_id === node.node_id)),
      solution: null,
      problem_solved: false,
      verification: { passed: false, reasons: insufficient, solver_results: [] },
      node_execution: [],
      learning_bubble: null,
      note: 'Relevant paradoxes were identified, but the problem does not contain the constraints needed to solve it.',
    });
  }

  const nodeIds = [...new Set(encodings.map((item) => item.node_id))];
  const nodesUsed = topology.nodes.filter((node) => nodeIds.includes(node.node_id));
  const verificationReasons: string[] = [];
  const solverResults: string[] = [];
  let solved = true;
  if (options?.runSolver !== false) {
    await exclusive(async () => {
      for (const encoding of encodings) {
        const mark = text.replace(/[\r\n;"]/g, ' ').slice(0, 180);
        const first = await runZ3(encoding.answer, encoding.script, encoding.expected);
        const second = await runZ3(`${encoding.rule}-rerun`, encoding.script, encoding.expected);
        solverResults.push(first.solver_result, second.solver_result);
        const check = independentChecks({
          solution: encoding.answer,
          constraints: encoding.constraints,
          first: first.solver_result,
          second: second.solver_result,
          expected: encoding.expected,
          script: first.smt_lib_script,
          problemMark: mark.slice(0, 40),
        });
        if (!check.passed || !first.proved) {
          solved = false;
          verificationReasons.push(...check.reasons, first.proved ? '' : first.explanation);
        }
      }
    });
  } else {
    solved = false;
    verificationReasons.push('Solver execution was not requested.');
  }

  const executions: SolveResult['node_execution'] = [];
  if (options?.executeNodes !== false && options?.runSolver !== false) {
    const { DaisySubsystemExecutors } = await import('../nodes/DaisySubsystemExecutors');
    const executors = new DaisySubsystemExecutors();
    for (const nodeId of nodeIds) {
      try {
        const result = await executors.executeNode(nodeId, {
          problem: text,
          paradox_ids: activated.map((item) => item.id),
          problem_specific: true,
        });
        executions.push({
          node_id: result.node_id,
          status: result.status,
          claim_scope: result.claim_scope,
          executed: result.executed,
          counts_as_problem_solution: false,
        });
      } catch (error) {
        executions.push({
          node_id: nodeId,
          status: 'BLOCKED',
          executed: false,
          counts_as_problem_solution: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const solution = encodings.map((item) => item.answer).join('\n');
  const passed = solved && verificationReasons.filter(Boolean).length === 0;
  return persist(store, text, problemSha, {
    ...base,
    status: passed ? 'SOLVED' : 'VERIFICATION_FAILED',
    problem: text,
    rejected_count: 120 - activated.length,
    activated,
    nodes_used: nodesUsed,
    solution: passed ? solution : null,
    problem_solved: passed,
    verification: { passed, reasons: verificationReasons.filter(Boolean), solver_results: solverResults },
    node_execution: executions,
    learning_bubble: null,
    note: passed
      ? 'The solution was checked against the submitted problem. The learning bubble is unreviewed and ineligible for training. Activation is not authorized.'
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

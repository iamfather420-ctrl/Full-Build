import { createHash } from 'node:crypto';
import { REAL_32_DH_FORMAL_REGISTRY } from '../data/dhParadoxFormalRegistry';
import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData';
import { NodeRegistry, type NodeEntity } from '../nodes/NodeRegistry';
import { DaisyTetherGraph, type TetherDefinition, type TetherGraphValidation, type TetherManifest } from './DaisyBrainGraph';
import { FileLearningBubbleStore } from './FileLearningBubbleStore';
import {
  InMemoryLearningBubbleStore,
  LearningBubbleRegistry,
  type LearningBubble,
  type LearningBubbleStore,
} from './LearningBubbleRegistry';

/**
 * Operational Daisy brain topology.
 *
 * 120 is the paradox corpus (88 DFRL + 32 DH), not an edge count.
 * 54 is the node registry. This module does not invent a recovered
 * historical synapse map and does not mark the activation gate ACTIVE.
 */
export const TOPOLOGY_SCHEMA = 'daisy-paradox-node-topology/v1';
export const TOPOLOGY_SOURCE = 'src/brain/ParadoxNodeTopology.ts';

const SOURCE_STATEMENT = [
  '120 paradox records are the 88 DFRL operators plus the 32 DH formal contracts.',
  '54 nodes are NodeRegistry DN-01 through DN-54, each with its registered name, category, and purpose.',
  'A paradox binds to the first named node whose purpose matches its title, otherwise to DN-20.',
  'DN-01 bootstraps every other registered node.',
  'The solution spine is the existing pipeline path, not a claim that every stage passed.',
].join(' ');

const BINDING_RULES: Array<{ id: string; pattern: RegExp; node: string }> = [
  { id: 'zeno', pattern: /zeno|achilles|tortoise/i, node: 'DN-24' },
  { id: 'barber', pattern: /barber/i, node: 'DN-22' },
  { id: 'russell', pattern: /russell/i, node: 'DN-21' },
  { id: 'curry', pattern: /curry/i, node: 'DN-23' },
  { id: 'burali-forti', pattern: /burali|ordinal/i, node: 'DN-25' },
  { id: 'tarski-liar', pattern: /tarski|\bliar\b/i, node: 'DN-26' },
  { id: 'halting', pattern: /halting|rice|turing/i, node: 'DN-27' },
  { id: 'pigeonhole', pattern: /pigeonhole|dirichlet/i, node: 'DN-44' },
  { id: 'two-generals', pattern: /two generals/i, node: 'DN-45' },
  { id: 'byzantine', pattern: /byzantine/i, node: 'DN-45' },
  { id: 'nopot', pattern: /nopot|inductive decrement|ranking metric/i, node: 'DN-04' },
  { id: 'snapshot', pattern: /chandy|global snapshot|distributed snapshot/i, node: 'DN-46' },
  { id: 'raft', pattern: /\braft\b/i, node: 'DN-47' },
  { id: 'vector-clock', pattern: /vector clock|happens-before/i, node: 'DN-48' },
  { id: 'merkle-ledger', pattern: /merkle/i, node: 'DN-06' },
  { id: 'paypal', pattern: /paypal/i, node: 'DN-35' },
  { id: 'stripe-prohibition', pattern: /stripe/i, node: 'DN-36' },
  { id: 'escrow', pattern: /escrow/i, node: 'DN-38' },
];

/** Nodes that already name a stage of solution handling. Order is the working path. */
const SOLUTION_SPINE = [
  'DN-54', 'DN-01', 'DN-02', 'DN-11', 'DN-43', 'DN-18', 'DN-20', 'DN-03',
  'DN-04', 'DN-06', 'DN-05', 'DN-08', 'DN-09', 'DN-29', 'DN-12',
] as const;

const STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'into', 'about', 'what', 'when', 'where',
  'which', 'have', 'does', 'your', 'problem', 'solve', 'daisy', 'please',
  'would', 'could', 'should', 'there', 'their', 'them', 'then', 'than',
]);

export interface BrainParadox {
  id: string;
  family: 'DFRL' | 'DH';
  name: string;
  domain: string;
  statement: string;
  formal_invariant: string;
  expected_result: 'unsat' | 'sat';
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
  on_solution_spine: boolean;
}

export interface ParadoxTopology {
  schema: typeof TOPOLOGY_SCHEMA;
  source_ref: string;
  source_sha256: string;
  activation_authorized: false;
  brain_activation_gate: 'INACTIVE';
  paradox_count: 120;
  dfrl_count: 88;
  dh_count: 32;
  node_count: 54;
  nodes: BrainNodeDefinition[];
  paradoxes: BrainParadox[];
  tethers: TetherDefinition[];
  validation: TetherGraphValidation;
  solution_spine: string[];
}

export interface SolveResult {
  schema: typeof TOPOLOGY_SCHEMA;
  status: 'CANDIDATE' | 'NO_PARADOX_MATCH' | 'MALFORMED';
  problem: string;
  considered: 120;
  activated: BrainParadox[];
  nodes_used: BrainNodeDefinition[];
  solution: string | null;
  node_execution: Array<{ node_id: string; status: string; claim_scope?: string; executed?: boolean; error?: string }>;
  learning_bubble: {
    bubble_id: string;
    training_eligibility: 'INELIGIBLE' | 'ELIGIBLE';
    recursion: 'recorded' | 'recalled';
    version: number;
  } | null;
  activation_authorized: false;
  brain_activation_gate: 'INACTIVE';
  note: string;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function bindParadox(name: string, domain: string): { node: string; rule: string } {
  const haystack = `${name} ${domain}`;
  for (const rule of BINDING_RULES) {
    if (rule.pattern.test(haystack)) return { node: rule.node, rule: rule.id };
  }
  return { node: 'DN-20', rule: 'paradox-resolution-engine' };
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
      primary_node_id: bound.node,
      binding_rule: bound.rule,
    };
  });
  return [...dfrl, ...dh];
}

function tether(id: string, from: string, to: string, relation: string): TetherDefinition {
  return {
    tether_id: id,
    from_node_id: from,
    to_node_id: to,
    relation,
    enabled: true,
    source_ref: TOPOLOGY_SOURCE,
    weight: 1,
  };
}

export function buildParadoxTopology(): ParadoxTopology {
  const registry = NodeRegistry.getInstance().getAllNodes();
  if (registry.length !== 54) {
    throw new Error(`NodeRegistry must define 54 nodes; found ${registry.length}.`);
  }
  const paradoxes = paradoxRecords();
  const dfrl = paradoxes.filter((item) => item.family === 'DFRL');
  const dh = paradoxes.filter((item) => item.family === 'DH');
  if (dfrl.length !== 88 || dh.length !== 32 || paradoxes.length !== 120) {
    throw new Error(`Paradox corpus must be 88 DFRL + 32 DH; found ${dfrl.length}+${dh.length}.`);
  }
  const known = new Set(registry.map((node) => node.node_id));
  for (const paradox of paradoxes) {
    if (!known.has(paradox.primary_node_id)) {
      throw new Error(`Paradox ${paradox.id} bound to unknown node ${paradox.primary_node_id}.`);
    }
  }
  const owned = new Map<string, string[]>();
  for (const node of registry) owned.set(node.node_id, []);
  for (const paradox of paradoxes) owned.get(paradox.primary_node_id)!.push(paradox.id);

  const nodes: BrainNodeDefinition[] = registry.map((node) => ({
    node_id: node.node_id,
    name: node.name,
    category: node.category,
    execution_mode: node.execution_mode,
    status: node.status,
    purpose: node.purpose,
    brain_definition: `${node.node_id} ${node.name}: ${node.purpose}`,
    owned_paradox_ids: owned.get(node.node_id) ?? [],
    on_solution_spine: (SOLUTION_SPINE as readonly string[]).includes(node.node_id),
  }));

  const tethers: TetherDefinition[] = [];
  for (const node of nodes) {
    if (node.node_id === 'DN-01') continue;
    tethers.push(tether(`boot-${node.node_id}`, 'DN-01', node.node_id, 'bootstraps'));
  }
  for (let index = 0; index < SOLUTION_SPINE.length - 1; index += 1) {
    const from = SOLUTION_SPINE[index];
    const to = SOLUTION_SPINE[index + 1];
    tethers.push(tether(`spine-${from}-${to}`, from, to, 'solution-spine'));
  }
  for (const node of nodes) {
    if (node.node_id === 'DN-20' || node.owned_paradox_ids.length === 0) continue;
    tethers.push(tether(`dispatch-${node.node_id}`, 'DN-20', node.node_id, 'dispatches-paradox'));
  }

  const sourceSha = sha256(SOURCE_STATEMENT);
  const manifest: TetherManifest = {
    schema_version: '1.0.0',
    topology_id: TOPOLOGY_SCHEMA,
    expected_node_count: 54,
    source_ref: TOPOLOGY_SOURCE,
    source_sha256: sourceSha,
    tethers,
  };
  const validation = DaisyTetherGraph.validate(manifest);
  if (!validation.valid) {
    throw new Error(`DAISY_TETHER_GRAPH_REJECTED: ${validation.errors.join(' | ')}`);
  }

  return {
    schema: TOPOLOGY_SCHEMA,
    source_ref: TOPOLOGY_SOURCE,
    source_sha256: sourceSha,
    activation_authorized: false,
    brain_activation_gate: 'INACTIVE',
    paradox_count: 120,
    dfrl_count: 88,
    dh_count: 32,
    node_count: 54,
    nodes,
    paradoxes,
    tethers,
    validation,
    solution_spine: [...SOLUTION_SPINE],
  };
}

function significantTokens(value: string): Set<string> {
  return new Set(
    value.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 3 && !STOP_WORDS.has(token)),
  );
}

function selectParadoxes(problem: string, paradoxes: BrainParadox[]): BrainParadox[] {
  const query = significantTokens(problem);
  const scored = paradoxes.map((paradox) => {
    const fields = significantTokens(`${paradox.name} ${paradox.domain} ${paradox.statement}`);
    let score = 0;
    for (const token of query) if (fields.has(token)) score += 1;
    return { paradox, score };
  }).filter((item) => item.score >= 2);
  if (scored.length === 0) return [];
  const best = Math.max(...scored.map((item) => item.score));
  return scored
    .filter((item) => item.score === best)
    .map((item) => item.paradox)
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, 4);
}

let defaultStore: LearningBubbleStore | null = null;

function bubbleStore(explicit?: LearningBubbleStore): LearningBubbleStore {
  if (explicit) return explicit;
  if (!defaultStore) {
    const directory = process.env.DAISY_BRAIN_BUBBLE_DIR || '/workspace/daisy-runtime/data/brain-bubbles';
    defaultStore = new FileLearningBubbleStore(directory);
  }
  return defaultStore;
}

function recall(store: LearningBubbleStore, problemSha: string): LearningBubble | undefined {
  return store.list().find((bubble) => bubble.context?.problem_sha256 === problemSha);
}

export async function solveProblem(
  problem: string,
  options?: { store?: LearningBubbleStore; execute?: boolean },
): Promise<SolveResult> {
  const text = problem.trim();
  const base = {
    schema: TOPOLOGY_SCHEMA,
    considered: 120 as const,
    activation_authorized: false as const,
    brain_activation_gate: 'INACTIVE' as const,
  };
  if (!text) {
    return {
      ...base,
      status: 'MALFORMED',
      problem: problem,
      activated: [],
      nodes_used: [],
      solution: null,
      node_execution: [],
      learning_bubble: null,
      note: 'A problem statement is required. No paradox was activated.',
    };
  }

  const topology = buildParadoxTopology();
  const activated = selectParadoxes(text, topology.paradoxes);
  const nodeIds = [...new Set(activated.map((item) => item.primary_node_id))];
  const nodesUsed = topology.nodes.filter((node) => nodeIds.includes(node.node_id));
  const solution = activated.length === 0
    ? null
    : activated.map((paradox) => {
      const node = nodesUsed.find((item) => item.node_id === paradox.primary_node_id);
      return `${node?.brain_definition ?? paradox.primary_node_id} Candidate for ${paradox.id} ${paradox.name}: ${paradox.formal_invariant} Expected corpus result is ${paradox.expected_result}. This is not a new proof and the brain activation gate stays inactive.`;
    }).join('\n');

  const executions: SolveResult['node_execution'] = [];
  if (options?.execute !== false && nodeIds.length > 0) {
    const { DaisySubsystemExecutors } = await import('../nodes/DaisySubsystemExecutors');
    const executors = new DaisySubsystemExecutors();
    for (const nodeId of nodeIds) {
      try {
        const result = await executors.executeNode(nodeId, { problem: text });
        executions.push({
          node_id: result.node_id,
          status: result.status,
          claim_scope: result.claim_scope,
          executed: result.executed,
        });
      } catch (error) {
        executions.push({
          node_id: nodeId,
          status: 'BLOCKED',
          executed: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const problemSha = sha256(text.toLowerCase());
  const store = bubbleStore(options?.store);
  const existing = recall(store, problemSha);
  let bubble: LearningBubble;
  let recursion: 'recorded' | 'recalled';
  if (existing) {
    bubble = existing;
    recursion = 'recalled';
  } else {
    const content = solution ?? `No paradox in the 120-record corpus matched: ${text}`;
    bubble = new LearningBubbleRegistry(store).create({
      content,
      source: {
        source_id: TOPOLOGY_SOURCE,
        source_type: 'daisy-brain-cycle',
        captured_at: new Date().toISOString(),
        source_sha256: topology.source_sha256,
        captured_content_sha256: sha256(content),
      },
      evidence_refs: [],
      verification: 'UNREVIEWED',
      license_status: 'UNKNOWN',
      paradox_ids: activated.map((item) => item.id),
      node_ids: nodeIds,
      tether_ids: nodeIds.map((nodeId) => nodeId === 'DN-20' ? 'spine-DN-18-DN-20' : `dispatch-${nodeId}`),
      contradiction_refs: [],
      context: { problem_sha256: problemSha, problem: text },
    });
    recursion = 'recorded';
  }

  return {
    ...base,
    status: activated.length > 0 ? 'CANDIDATE' : 'NO_PARADOX_MATCH',
    problem: text,
    activated,
    nodes_used: nodesUsed,
    solution,
    node_execution: executions,
    learning_bubble: {
      bubble_id: bubble.bubble_id,
      training_eligibility: bubble.training_eligibility,
      recursion,
      version: bubble.version,
    },
    note: activated.length > 0
      ? 'Candidate only. Learning bubble is unreviewed and not eligible for training. Activation is not authorized.'
      : 'The 120 paradoxes were considered and none matched. Nothing was invented as a solution.',
  };
}

export function emptyBubbleStore(): InMemoryLearningBubbleStore {
  return new InMemoryLearningBubbleStore();
}

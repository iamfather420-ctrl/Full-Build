import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FileLearningBubbleStore } from './FileLearningBubbleStore';
import {
  buildParadoxTopology,
  emptyBubbleStore,
  independentChecks,
  solveProblem,
} from './ParadoxNodeTopology';

test('corpus has 88 DFRL, 32 DH, 120 unique records with required fields', () => {
  const topology = buildParadoxTopology();
  assert.equal(topology.dfrl_count, 88);
  assert.equal(topology.dh_count, 32);
  assert.equal(topology.paradoxes.length, 120);
  assert.equal(new Set(topology.paradoxes.map((item) => item.id)).size, 120);
  for (const paradox of topology.paradoxes) {
    assert.ok(paradox.name && paradox.statement && paradox.formal_invariant && paradox.smt_assertion);
    assert.ok(paradox.expected_result === 'unsat' || paradox.expected_result === 'sat');
  }
});

test('registry still defines the same 54 nodes and every executor case exists', () => {
  const topology = buildParadoxTopology();
  assert.equal(topology.node_count, 54);
  const ids = topology.nodes.map((node) => node.node_id);
  assert.deepEqual(ids, Array.from({ length: 54 }, (_, index) => `DN-${String(index + 1).padStart(2, '0')}`));
  const genesis = topology.nodes[0];
  assert.equal(genesis.name, 'Daisy Genesis Core');
  assert.match(genesis.purpose, /Root bootstrap/);
  const source = readFileSync(new URL('../nodes/DaisySubsystemExecutors.ts', import.meta.url), 'utf8');
  for (const id of ids) assert.match(source, new RegExp(`case '${id}'`));
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-001')?.primary_node_id, 'DN-24');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-002')?.primary_node_id, 'DN-21');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-003')?.primary_node_id, 'DN-22');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-005')?.primary_node_id, 'DN-23');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-012')?.primary_node_id, 'DN-23');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DH-P-009')?.primary_node_id, 'DN-23');
  assert.equal(topology.activation_authorized, false);
  assert.equal(topology.brain_activation_gate, 'INACTIVE');
});

test('known paradoxes route to their existing nodes without claiming a solution', async () => {
  const store = emptyBubbleStore();
  const cases: Array<[string, string]> = [
    ['Explain Zeno Achilles and the tortoise', 'DN-24'],
    ['State Russell and the set of sets that do not contain themselves', 'DN-21'],
    ['A barber shaves all and only those who do not shave themselves', 'DN-22'],
    ["Curry's sentence says that if it is true then falsehood follows", 'DN-23'],
    ['Is heterological heterological in the Grelling-Nelson paradox?', 'DN-23'],
    ['Explain the Burali-Forti paradox of the ordinal of all ordinals', 'DN-25'],
  ];
  for (const [problem, nodeId] of cases) {
    const result = await solveProblem(problem, { store: emptyBubbleStore(), runSolver: false, executeNodes: false });
    assert.equal(result.problem_solved, false);
    assert.ok(result.activated.some((item) => item.primary_node_id === nodeId), problem);
    assert.ok(result.activated.every((item) => item.why.length > 0));
  }
  assert.equal(store.list().length, 0);
});

test('a catalog-sized pigeonhole result is not accepted unless it contains the submitted counts', () => {
  const failed = independentChecks({
    solution: 'Four items do not fit in three holes.',
    constraints: ['5', '2'],
    first: 'unsat',
    second: 'unsat',
    expected: 'unsat',
    script: '; problem: five accounts and only two managers',
    problemMark: 'five accounts',
  });
  assert.equal(failed.passed, false);
  const passed = independentChecks({
    solution: 'Submitted problem: five accounts and only two. 5 items cannot fit in 2 places.',
    constraints: ['5', '2'],
    first: 'unsat',
    second: 'unsat',
    expected: 'unsat',
    script: '; problem: five accounts and only two managers',
    problemMark: 'five accounts',
  });
  assert.equal(passed.passed, true);
});

test('business assignment uses the stated counts, not a canned theorem', async () => {
  const result = await solveProblem(
    'Five customer accounts must each receive its own dedicated account manager, but the firm has only two managers.',
    { store: emptyBubbleStore(), runSolver: true, executeNodes: false },
  );
  assert.equal(result.status, 'SOLVED');
  assert.equal(result.problem_solved, true);
  assert.match(result.solution ?? '', /Submitted problem:/);
  assert.match(result.solution ?? '', /\b5\b/);
  assert.match(result.solution ?? '', /\b2\b/);
  assert.ok(result.activated.some((item) => item.primary_node_id === 'DN-44'));
  assert.equal(result.learning_bubble?.verification, 'UNREVIEWED');
  assert.equal(result.learning_bubble?.training_eligibility, 'INELIGIBLE');
  assert.equal(result.activation_authorized, false);
});

test('technical termination uses the stated start value', async () => {
  const result = await solveProblem(
    'Starting from integer n = 8, replace n with n - 1 while n stays above 0. Does this process terminate?',
    { store: emptyBubbleStore(), runSolver: true, executeNodes: false },
  );
  assert.equal(result.problem_solved, true);
  assert.match(result.solution ?? '', /n = 8/);
  assert.ok(result.activated.some((item) => item.primary_node_id === 'DN-04'));
});

test('two different paradoxes are solved together when the problem states both', async () => {
  const result = await solveProblem(
    'Achilles runs at speed 10, the tortoise runs at speed 2, with a head start of 16. Separately, a barber shaves all and only those who do not shave themselves.',
    { store: emptyBubbleStore(), runSolver: true, executeNodes: false },
  );
  assert.equal(result.problem_solved, true);
  const nodes = new Set(result.activated.map((item) => item.primary_node_id));
  assert.ok(nodes.has('DN-24'));
  assert.ok(nodes.has('DN-22'));
  assert.match(result.solution ?? '', /\b10\b/);
  assert.match(result.solution ?? '', /\b16\b/);
});

test('missing quantities do not invent an Achilles result', async () => {
  const result = await solveProblem('Can Achilles overtake the tortoise?', {
    store: emptyBubbleStore(),
    runSolver: true,
    executeNodes: true,
  });
  assert.equal(result.status, 'INSUFFICIENT');
  assert.equal(result.problem_solved, false);
  assert.equal(result.solution, null);
  assert.equal(result.node_execution.length, 0);
});

test('an unrelated problem does not get a fabricated answer', async () => {
  const result = await solveProblem('purple calendar stapler', {
    store: emptyBubbleStore(),
    runSolver: true,
    executeNodes: true,
  });
  assert.equal(result.status, 'NO_PARADOX_MATCH');
  assert.equal(result.solution, null);
  assert.equal(result.problem_solved, false);
});

test('a repeated problem is recalled and not reported as a new execution', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'daisy-bubbles-'));
  const firstStore = new FileLearningBubbleStore(directory);
  const first = await solveProblem(
    'Five shipments must each receive its own dedicated dock, but the yard has only two docks.',
    { store: firstStore, runSolver: true, executeNodes: false },
  );
  assert.equal(first.fresh_execution, true);
  const secondStore = new FileLearningBubbleStore(directory);
  const second = await solveProblem(
    'Five shipments must each receive its own dedicated dock, but the yard has only two docks.',
    { store: secondStore, runSolver: true, executeNodes: true },
  );
  assert.equal(second.fresh_execution, false);
  assert.equal(second.learning_bubble?.recursion, 'recalled');
  assert.equal(second.learning_bubble?.bubble_id, first.learning_bubble?.bubble_id);
  assert.equal(second.learning_bubble?.verification, 'UNREVIEWED');
  assert.equal(second.learning_bubble?.training_eligibility, 'INELIGIBLE');
  assert.equal(second.node_execution.length, 0);
});

test('the assigned node is invoked and its catalog status is not the problem verdict', async () => {
  const result = await solveProblem(
    'Five invoices must each receive its own dedicated clerk, but the office has only two clerks.',
    { store: emptyBubbleStore(), runSolver: true, executeNodes: true },
  );
  assert.equal(result.problem_solved, true);
  assert.equal(result.node_execution.length, 1);
  assert.equal(result.node_execution[0].node_id, 'DN-44');
  assert.equal(result.node_execution[0].counts_as_problem_solution, false);
  assert.equal(result.node_execution[0].executed, true);
});

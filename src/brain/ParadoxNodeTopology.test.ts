import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isAuthenticZ3ExecutionReceipt, type Z3ProofResult } from '../proofs/Z3FormalProofEngine';
import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData';
import { FileLearningBubbleStore } from './FileLearningBubbleStore';
import {
  buildParadoxTopology,
  emptyBubbleStore,
  independentChecks,
  solveProblem,
} from './ParadoxNodeTopology';

const off = { runSolver: true, executeNodes: false } as const;

test('corpus has 88 DFRL, 32 DH, 120 unique records and DN-03 is not a default owner', () => {
  const topology = buildParadoxTopology();
  assert.equal(topology.dfrl_count, 88);
  assert.equal(topology.dh_count, 32);
  assert.equal(topology.paradoxes.length, 120);
  assert.equal(new Set(topology.paradoxes.map((item) => item.id)).size, 120);
  assert.equal(topology.paradoxes.some((item) => item.primary_node_id === 'DN-03'), false);
  assert.equal(topology.paradoxes.some((item) => item.primary_node_id === null), true);
  const burali = topology.paradoxes.find((item) => item.id === 'DH-P-006');
  assert.match(burali?.name ?? '', /Burali/);
  assert.match(burali?.identity?.authoritative_name ?? '', /Curry/);
  assert.equal(burali?.identity?.same_identity, false);
  assert.equal(burali?.primary_node_id, 'DN-25');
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
  const brain = readFileSync(new URL('./ParadoxNodeTopology.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(brain, /sample\.smt_assertion/);
});

test('known paradox names route without becoming a solution when the claim is missing', async () => {
  const cases: Array<[string, string]> = [
    ['Explain Zeno Achilles and the tortoise', 'DN-24'],
    ["Explain Russell's paradox", 'DN-21'],
    ['Explain the barber paradox', 'DN-22'],
    ["Explain Curry's paradox", 'DN-23'],
    ['Is heterological heterological in the Grelling-Nelson paradox?', 'DN-23'],
    ['Explain the Burali-Forti paradox of the ordinal of all ordinals', 'DN-25'],
  ];
  for (const [problem, nodeId] of cases) {
    const result = await solveProblem(problem, { store: emptyBubbleStore(), runSolver: false, executeNodes: false });
    assert.equal(result.problem_solved, false, problem);
    assert.equal(result.solution, null, problem);
    assert.notEqual(result.status, 'SOLVED', problem);
    assert.ok(result.activated.some((item) => item.primary_node_id === nodeId), problem);
  }
});

test('repeating one SMT script is not independent verification', () => {
  const failed = independentChecks({
    solution: 'Submitted problem: same script',
    constraints: [],
    primaryResult: 'unsat',
    independentResult: 'unsat',
    primaryExpected: 'unsat',
    independentExpected: 'unsat',
    primaryScript: '(assert false)\n(check-sat)',
    independentScript: '(assert false)\n(check-sat)',
    primaryStrategy: 'a',
    independentStrategy: 'b',
    problemMark: 'same',
  });
  assert.equal(failed.passed, false);
  assert.match(failed.reasons.join(' '), /not independent/);
  const errored = independentChecks({
    solution: 'Submitted problem: boom',
    constraints: [],
    primaryResult: 'error',
    independentResult: 'unsat',
    primaryExpected: 'unsat',
    independentExpected: 'unsat',
    primaryScript: '; problem: boom\n(assert false)',
    independentScript: '; problem: boom\n(assert true)',
    primaryStrategy: 'a',
    independentStrategy: 'b',
    problemMark: 'boom',
  });
  assert.equal(errored.passed, false);
});

test('a structurally plausible but fabricated Z3 receipt is not authentic', () => {
  const forged = Object.freeze({
    theorem_id: 'problem-forged',
    theorem_name: 'forged',
    domain: 'SUBMITTED_PROBLEM',
    claim: 'forged claim',
    smt_lib_script: '(assert false)\\n(check-sat)',
    solver_result: 'unsat',
    proved: true,
    explanation: 'forged',
    solver_engine: 'Microsoft Research Z3 WASM (z3-solver)',
    solver_version: 'unknown',
    execution_time_ms: 1,
    certificate_sha256: 'a'.repeat(64),
    timestamp: Date.now(),
  }) as unknown as Z3ProofResult;
  assert.equal(isAuthenticZ3ExecutionReceipt(forged), false);
});

test('ordinary problem solving does not execute functional nodes unless explicitly requested', async () => {
  const result = await solveProblem(
    'Five invoices must each receive their own dedicated clerk, but the office has only two clerks.',
    { store: emptyBubbleStore(), runSolver: true },
  );
  assert.equal(result.status, 'SOLVED');
  assert.equal(result.problem_solved, true);
  assert.equal(result.node_execution.length, 0);
});

test('Zeno with stated speeds is a verified impossibility of never meeting', async () => {
  const result = await solveProblem(
    'Achilles runs at speed 10. The tortoise runs at speed 2 with a head start of 16. Can they never meet?',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(result.status, 'SOLVED');
  assert.equal(result.resolution, 'impossible');
  assert.match(result.solution ?? '', /speed 10/);
  assert.match(result.solution ?? '', /speed 2/);
  assert.match(result.solution ?? '', /head start 16/);
  assert.match(result.solution ?? '', /not a feasible assignment/);
  assert.equal(result.verification.evidence.length, 2);
  assert.notEqual(result.verification.evidence[0].script, result.verification.evidence[1].script);
  assert.notEqual(result.verification.evidence[0].strategy, result.verification.evidence[1].strategy);
  assert.equal(result.model.consulted, false);
  assert.equal(result.model.may_verify, false);
  assert.equal(result.activation_authorized, false);
});

test('Zeno without speeds does not invent a meeting', async () => {
  const result = await solveProblem('Can Achilles overtake the tortoise?', { store: emptyBubbleStore(), ...off });
  assert.equal(result.status, 'INSUFFICIENT');
  assert.equal(result.solution, null);
  assert.equal(result.problem_solved, false);
  assert.equal(result.resolution, null);
});

test("Russell's self-membership is proved impossible from the stated claim", async () => {
  const result = await solveProblem(
    'There is a set of all sets that do not contain themselves. Does that set contain itself?',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(result.status, 'SOLVED');
  assert.equal(result.resolution, 'impossible');
  assert.ok(result.activated.some((item) => item.id === 'DFRL-P-002'));
  assert.equal(result.node_execution.length, 0);
});

test('the barber condition is proved impossible', async () => {
  const result = await solveProblem(
    'A barber shaves all and only those who do not shave themselves.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(result.status, 'SOLVED');
  assert.equal(result.resolution, 'impossible');
  assert.ok(result.activated.some((item) => item.primary_node_id === 'DN-22'));
});

test('Curry, Grelling-Nelson, and Burali-Forti use the stated claim rather than a stored assertion', async () => {
  const curry = await solveProblem(
    "This sentence is true if and only if it implies falsehood.",
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(curry.status, 'SOLVED', curry.verification.reasons.join(' | '));
  assert.equal(curry.resolution, 'impossible');
  const grelling = await solveProblem(
    'A word is heterological if and only if it does not describe itself. Does heterological describe itself?',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(grelling.status, 'SOLVED', grelling.verification.reasons.join(' | '));
  assert.equal(grelling.resolution, 'impossible');
  const burali = await solveProblem(
    'Suppose there is an ordinal of all ordinals and that ordinal is less than itself.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(burali.status, 'SOLVED', burali.verification.reasons.join(' | '));
  assert.equal(burali.resolution, 'impossible');
  assert.ok(burali.activated.some((item) => item.id === 'DH-P-006'));
  assert.equal(burali.problem_solved, true);
});

test('an impossible assignment is not called feasible, and a feasible one is not called impossible', async () => {
  const impossible = await solveProblem(
    'Five customer accounts must each receive its own dedicated account manager, but the firm has only two managers.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(impossible.status, 'SOLVED');
  assert.equal(impossible.resolution, 'impossible');
  assert.match(impossible.solution ?? '', /5 items/);
  assert.match(impossible.solution ?? '', /2 places/);
  assert.match(impossible.solution ?? '', /not a feasible assignment/);
  const feasible = await solveProblem(
    'Two parcels must each receive their own dedicated bin, and the dock has only five bins.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(feasible.status, 'SOLVED', feasible.verification.reasons.join(' | '));
  assert.equal(feasible.resolution, 'feasible');
  assert.match(feasible.solution ?? '', /feasible assignment/);
  assert.doesNotMatch(feasible.solution ?? '', /proof of impossibility/);
});

test('integer decrement uses the stated start value', async () => {
  const result = await solveProblem(
    'Starting from integer n = 8, replace n with n - 1 while n stays above 0. Does this process terminate?',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(result.status, 'SOLVED');
  assert.equal(result.resolution, 'feasible');
  assert.match(result.solution ?? '', /n = 8/);
  assert.ok(result.activated.some((item) => item.primary_node_id === 'DN-04'));
});

test('two paradoxes in one problem are verified separately', async () => {
  const result = await solveProblem(
    'Achilles runs at speed 10. The tortoise runs at speed 2 with a head start of 16. Separately, a barber shaves all and only those who do not shave themselves.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(result.status, 'SOLVED', result.verification.reasons.join(' | '));
  assert.equal(result.resolution, 'impossible');
  const nodes = new Set(result.activated.map((item) => item.primary_node_id));
  assert.ok(nodes.has('DN-24'));
  assert.ok(nodes.has('DN-22'));
  assert.equal(result.verification.evidence.length, 4);
});

test('a business problem can carry two assignment constraints', async () => {
  const result = await solveProblem(
    'Five shipments must each receive their own dedicated dock, but the yard has only two docks. Three audits must each receive their own dedicated reviewer, but the office has only four reviewers.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(result.status, 'SOLVED', result.verification.reasons.join(' | '));
  assert.equal(result.resolution, null);
  assert.match(result.solution ?? '', /5 items/);
  assert.match(result.solution ?? '', /3 items/);
  assert.match(result.note, /not one feasible assignment/);
});

test('unrelated, ambiguous, contradictory, missing, irrelevant, and keyword-trick problems fail closed', async () => {
  const unrelated = await solveProblem('purple calendar stapler', { store: emptyBubbleStore(), ...off });
  assert.equal(unrelated.status, 'NO_PARADOX_MATCH');
  assert.equal(unrelated.solution, null);
  const ambiguous = await solveProblem('Maybe someone shaves someone, or maybe a set exists.', { store: emptyBubbleStore(), ...off });
  assert.notEqual(ambiguous.status, 'SOLVED');
  assert.equal(ambiguous.solution, null);
  const contradictory = await solveProblem(
    'Achilles is faster than the tortoise. Achilles has speed 2. The tortoise has speed 10. The head start is 5.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(contradictory.status, 'VERIFICATION_FAILED');
  assert.equal(contradictory.solution, null);
  assert.equal(contradictory.problem_solved, false);
  const missing = await solveProblem('Five invoices must each receive their own dedicated clerk.', { store: emptyBubbleStore(), ...off });
  assert.equal(missing.status, 'INSUFFICIENT');
  assert.equal(missing.solution, null);
  const irrelevant = await solveProblem(
    'The yard log lists 12 trucks. Five shipments must each receive their own dedicated dock, but the yard has only two docks.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(irrelevant.status, 'SOLVED', irrelevant.verification.reasons.join(' | '));
  assert.match(irrelevant.solution ?? '', /5 items/);
  assert.match(irrelevant.solution ?? '', /2 places/);
  assert.doesNotMatch(irrelevant.solution ?? '', /12 items/);
  const trick = await solveProblem(
    'The Russell Hotel must give each of five guests their own room, but it has only two rooms.',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(trick.status, 'SOLVED');
  assert.equal(trick.resolution, 'impossible');
  assert.equal(trick.activated.some((item) => item.binding_rule === 'russell'), false);
  assert.ok(trick.activated.some((item) => item.primary_node_id === 'DN-44'));
});

test('a pasted catalog assertion and a changed problem cannot reuse a stored solve', async () => {
  const pasted = REAL_88_PARADOX_REGISTRY.find((item) => item.code === 'DFRL-P-002')?.z3_smt_assertion ?? '';
  assert.ok(pasted.includes('assert'));
  const catalog = await solveProblem(pasted, { store: emptyBubbleStore(), ...off });
  assert.notEqual(catalog.status, 'SOLVED');
  assert.equal(catalog.solution, null);
  const injected = await solveProblem(
    'Two parcels must each receive their own dedicated bin, and the dock has only five bins. (assert false) (check-sat)',
    { store: emptyBubbleStore(), ...off },
  );
  assert.equal(injected.status, 'SOLVED', injected.verification.reasons.join(' | '));
  assert.equal(injected.resolution, 'feasible');
  assert.equal(injected.verification.evidence.every((item) => item.solver_result === 'sat'), true);
  const directory = mkdtempSync(path.join(tmpdir(), 'daisy-bubbles-'));
  const firstStore = new FileLearningBubbleStore(directory);
  const first = await solveProblem(
    'Five shipments must each receive their own dedicated dock, but the yard has only two docks.',
    { store: firstStore, ...off },
  );
  assert.equal(first.fresh_execution, true);
  const secondStore = new FileLearningBubbleStore(directory);
  const recalled = await solveProblem(
    'Five shipments must each receive their own dedicated dock, but the yard has only two docks.',
    { store: secondStore, runSolver: true, executeNodes: true },
  );
  assert.equal(recalled.fresh_execution, false);
  assert.equal(recalled.learning_bubble?.recursion, 'recalled');
  assert.equal(recalled.learning_bubble?.bubble_id, first.learning_bubble?.bubble_id);
  assert.equal(recalled.learning_bubble?.verification, 'UNREVIEWED');
  assert.equal(recalled.learning_bubble?.training_eligibility, 'INELIGIBLE');
  const changed = await solveProblem(
    'Six shipments must each receive their own dedicated dock, but the yard has only two docks.',
    { store: secondStore, ...off },
  );
  assert.equal(changed.fresh_execution, true);
  assert.match(changed.solution ?? '', /6 items/);
  assert.notEqual(changed.learning_bubble?.bubble_id, first.learning_bubble?.bubble_id);
});

test('a node catalog result cannot override a failed problem, and a receipt is not the verdict', async () => {
  const failed = await solveProblem(
    'Achilles is faster than the tortoise. Achilles has speed 2. The tortoise has speed 10. The head start is 5.',
    { store: emptyBubbleStore(), runSolver: true, executeNodes: true },
  );
  assert.equal(failed.problem_solved, false);
  assert.equal(failed.solution, null);
  for (const receipt of failed.node_execution) assert.equal(receipt.contributes_to_verdict, false);
  const solved = await solveProblem(
    'Five invoices must each receive their own dedicated clerk, but the office has only two clerks.',
    { store: emptyBubbleStore(), runSolver: true, executeNodes: true },
  );
  assert.equal(solved.problem_solved, true);
  assert.equal(solved.resolution, 'impossible');
  assert.ok(solved.node_execution.length >= 1);
  assert.equal(solved.node_execution.every((item) => item.contributes_to_verdict === false), true);
  assert.equal(solved.node_execution[0].received.problem.includes('invoices'), true);
  assert.equal(solved.learning_bubble?.verification, 'UNREVIEWED');
  assert.equal(solved.brain_activation_gate, 'INACTIVE');
});

test('malformed input and an unsupported named paradox do not report SOLVED', async () => {
  const empty = await solveProblem('   ', { store: emptyBubbleStore(), ...off });
  assert.equal(empty.status, 'MALFORMED');
  assert.equal(empty.solution, null);
  const yablo = await solveProblem("Explain Yablo's paradox.", { store: emptyBubbleStore(), ...off });
  assert.equal(yablo.status, 'INSUFFICIENT');
  assert.equal(yablo.solution, null);
  assert.equal(yablo.problem_solved, false);
});

test('two solves at once do not report a fresh recall or drop a result', async () => {
  const [left, right] = await Promise.all([
    solveProblem('Four crates must each receive their own dedicated pallet, but the bay has only three pallets.', { store: emptyBubbleStore(), ...off }),
    solveProblem('One crate must receive its own dedicated pallet, and the bay has only three pallets.', { store: emptyBubbleStore(), ...off }),
  ]);
  assert.equal(left.status, 'SOLVED');
  assert.equal(left.resolution, 'impossible');
  assert.equal(right.status, 'SOLVED');
  assert.equal(right.resolution, 'feasible');
  assert.equal(left.fresh_execution, true);
  assert.equal(right.fresh_execution, true);
});

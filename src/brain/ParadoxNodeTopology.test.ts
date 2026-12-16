import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildParadoxTopology, solveProblem, emptyBubbleStore } from './ParadoxNodeTopology';

test('topology defines all 54 nodes and binds all 120 paradoxes', () => {
  const topology = buildParadoxTopology();
  assert.equal(topology.node_count, 54);
  assert.equal(topology.nodes.length, 54);
  assert.equal(topology.paradox_count, 120);
  assert.equal(topology.dfrl_count, 88);
  assert.equal(topology.dh_count, 32);
  assert.equal(topology.activation_authorized, false);
  assert.equal(topology.brain_activation_gate, 'INACTIVE');
  assert.equal(topology.validation.valid, true);
  assert.equal(new Set(topology.nodes.map((node) => node.node_id)).size, 54);
  for (const node of topology.nodes) {
    assert.ok(node.brain_definition.includes(node.node_id));
    assert.ok(node.purpose.length > 0);
    assert.ok(node.name.length > 0);
  }
  const bound = new Set(topology.paradoxes.map((item) => item.id));
  assert.equal(bound.size, 120);
  const nodeIds = new Set(topology.nodes.map((node) => node.node_id));
  for (const paradox of topology.paradoxes) {
    assert.ok(nodeIds.has(paradox.primary_node_id));
  }
  const owned = topology.paradoxes.reduce((sum, item) => sum + 1, 0);
  assert.equal(owned, topology.nodes.reduce((sum, node) => sum + node.owned_paradox_ids.length, 0));
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-001')?.primary_node_id, 'DN-24');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DH-P-001')?.primary_node_id, 'DN-24');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-002')?.primary_node_id, 'DN-21');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-003')?.primary_node_id, 'DN-22');
  assert.equal(topology.paradoxes.find((item) => item.id === 'DFRL-P-005')?.primary_node_id, 'DN-23');
  assert.ok(topology.tethers.every((edge) => edge.source_ref === 'src/brain/ParadoxNodeTopology.ts'));
  assert.equal(topology.nodes.filter((node) => node.node_id === 'DN-01')[0].owned_paradox_ids.length >= 0, true);
});

test('a matching problem returns a candidate and an ineligible learning bubble', async () => {
  const store = emptyBubbleStore();
  const first = await solveProblem('Explain Zeno Achilles and the tortoise', { store, execute: false });
  assert.equal(first.status, 'CANDIDATE');
  assert.ok(first.activated.some((item) => item.primary_node_id === 'DN-24'));
  assert.equal(first.learning_bubble?.training_eligibility, 'INELIGIBLE');
  assert.equal(first.learning_bubble?.recursion, 'recorded');
  assert.equal(first.activation_authorized, false);
  assert.match(first.solution ?? '', /DN-24/);

  const second = await solveProblem('Explain Zeno Achilles and the tortoise', { store, execute: false });
  assert.equal(second.learning_bubble?.recursion, 'recalled');
  assert.equal(second.learning_bubble?.bubble_id, first.learning_bubble?.bubble_id);
});

test('an unrelated problem does not invent a paradox match', async () => {
  const result = await solveProblem('purple calendar stapler', { store: emptyBubbleStore(), execute: false });
  assert.equal(result.status, 'NO_PARADOX_MATCH');
  assert.equal(result.activated.length, 0);
  assert.equal(result.solution, null);
  assert.equal(result.learning_bubble?.training_eligibility, 'INELIGIBLE');
});

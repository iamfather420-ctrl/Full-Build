import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSlvxVal004RegistrySnapshot } from './slvx_val_004_adapter';

test('SLVX-VAL-004 binds to the authoritative node, paradox, gate, and pipeline catalogs', () => {
  const snapshot = buildSlvxVal004RegistrySnapshot();
  assert.equal(snapshot.evidence_scope, 'CATALOG_STRUCTURE_ONLY');
  assert.equal(snapshot.validation.status, 'STRUCTURE_VALID', snapshot.validation.errors.join('\n'));
  assert.equal(snapshot.nodes.count, 54);
  assert.equal(snapshot.nodes.ids.length, 54);
  assert.equal(snapshot.nodes.dn36.id, 'DN-36');
  assert.match(snapshot.nodes.dn36.name ?? '', /policy/i);
  assert.equal(snapshot.paradoxes.dfrl_count, 88);
  assert.equal(snapshot.paradoxes.dh_contract_count, 32);
  assert.equal(snapshot.paradoxes.paradox_registry_count, 32);
  assert.equal(snapshot.paradoxes.total_unique_cases, 120);
  assert.equal(snapshot.gates.sequential_system_gate_count, 45);
  assert.equal(snapshot.gates.closure_gate_count, 1);
  assert.equal(snapshot.gates.system_gate_count_including_closure, 46);
  assert.equal(snapshot.gates.pipeline_stage_gate_count, 21);
  assert.equal(snapshot.gates.total_gate_definitions, 67);
  assert.equal(snapshot.gates.closure_gate_id, 'GATE-46');
  assert.equal(snapshot.pipeline.stage_count, 21);
  assert.equal(snapshot.pipeline.stages.filter(stage => stage.name_matches_gate).length, 20);
  assert.equal(snapshot.pipeline.stages.find(stage => stage.stage === 14)?.mapping_status, 'LABEL_DRIFT');
  assert.ok(snapshot.validation.warnings.some(warning => warning.includes('PIPE-14')));
});

test('SLVX-VAL-004 does not claim Stage 14 runtime execution from catalog structure', () => {
  const snapshot = buildSlvxVal004RegistrySnapshot();
  const stage14 = snapshot.pipeline.stages.find(stage => stage.stage === 14);
  assert.ok(stage14);
  assert.equal(stage14.runtime_execution_status, 'NOT_EVALUATED');
  assert.equal(stage14.name_matches_gate, false);
  assert.equal(stage14.mapping_status, 'LABEL_DRIFT');
  assert.match(snapshot.pipeline.stage_14_boundary, /not evaluated/i);
});

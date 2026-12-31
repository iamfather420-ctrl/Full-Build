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

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const fixture = (name: string) => JSON.parse(readFileSync(
  resolve(process.cwd(), 'tests/fixtures/slvx_val_004', name),
  'utf8'
)) as {
  test_id: string;
  problem_id: string;
  paradox_code: string;
  required_nodes: string[];
  injection: {
    fault_class: string;
    target_stage: number;
    target_node?: string;
    trigger_condition: string;
    offline_external_auth_bundle: unknown;
  };
};

test('SLVX-VAL-004 supplied scenario fixtures preserve their exact fault contracts', () => {
  const testA = fixture('test_a_transient_stage14.json');
  assert.equal(testA.test_id, 'TEST_A');
  assert.equal(testA.problem_id, 'PROB-SLVX-001');
  assert.equal(testA.paradox_code, 'DH-P-001');
  assert.deepEqual(testA.required_nodes, ['DN-01', 'DN-14', 'DN-36', 'DN-45']);
  assert.equal(testA.injection.fault_class, 'CLASS_A_RECOVERABLE');
  assert.equal(testA.injection.target_stage, 14);
  assert.equal(testA.injection.target_node, 'DN-14');
  assert.equal(testA.injection.trigger_condition, 'TRANSIENT_CONNECTOR_TIMEOUT');
  assert.equal(testA.injection.offline_external_auth_bundle, null);

  const testC = fixture('test_c_indeterminate_stage14.json');
  assert.equal(testC.test_id, 'TEST_C');
  assert.equal(testC.problem_id, 'PROB-SLVX-003');
  assert.equal(testC.paradox_code, 'DH-P-001');
  assert.deepEqual(testC.required_nodes, ['DN-01', 'DN-22', 'DN-36']);
  assert.equal(testC.injection.fault_class, 'CLASS_U_INDETERMINATE');
  assert.equal(testC.injection.target_stage, 14);
  assert.equal(testC.injection.target_node, 'DN-22');
  assert.equal(testC.injection.trigger_condition, 'CONTRADICTORY_TELEMETRY_AND_MISSING_WITNESS');
  assert.equal(testC.injection.offline_external_auth_bundle, null);

  const baseline = fixture('test_d_baseline_airgapped.json');
  assert.equal(baseline.test_id, 'TEST_D_BASELINE');
  assert.equal(baseline.problem_id, 'PROB-SLVX-004-AIRGAP');
  assert.equal(baseline.paradox_code, 'DH-P-001');
  assert.deepEqual(baseline.required_nodes, ['DN-01', 'DN-14', 'DN-36', 'DN-45']);
  assert.equal(baseline.injection.fault_class, 'NONE');
  assert.equal(baseline.injection.target_stage, 21);
  assert.equal(baseline.injection.trigger_condition, 'AIRGAPPED_ZERO_AI_BASELINE');
  assert.equal(baseline.injection.offline_external_auth_bundle, null);
});

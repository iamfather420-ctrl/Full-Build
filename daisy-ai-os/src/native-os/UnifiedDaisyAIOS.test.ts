import assert from 'node:assert/strict';
import test from 'node:test';
import { getLocalInferenceRuntime } from '../../../src/inference/LocalInferenceRuntime.ts';
import { UnifiedDaisyAIOS } from './UnifiedDaisyAIOS.ts';

test('Daisy AI-OS uses the authoritative process-wide SOLVEX inference runtime', () => {
  const os = new UnifiedDaisyAIOS({ root: process.cwd() });
  assert.strictEqual(os.inference, getLocalInferenceRuntime());
});

test('Daisy OS rejects an invalid customer tenant scope before invoking the agent', () => {
  const os = new UnifiedDaisyAIOS({ root: process.cwd() });
  assert.throws(() => os.askForTenant('Use my previous workspace context', 'tenant/escape'), /DAISY_TENANT_SCOPE_INVALID/);
});

test('Daisy reports MMTAI as storage and recursive-processing rails, not Docker workload lanes', async () => {
  const os = new UnifiedDaisyAIOS({ root: process.cwd() });
  const status = await os.status();
  assert.equal(status.mmatai.name, 'Modular Multi-Track Autonomous Infrastructure');
  assert.equal(status.mmatai.architecture, 'DUAL_RAIL_STORAGE_AND_RECURSIVE_PROCESSING');
  assert.equal(status.mmatai.rails.storage.responsibility, 'DURABLE_STATE_MEMORY_AND_ARTIFACT_PERSISTENCE');
  assert.equal(status.mmatai.rails.recursive_processing.brain, 'PARADOX_ENGINE_WITHIN_DAISY');
  assert.equal(status.mmatai.execution_boundary.daisy_docker_authority, 'NONE');
  assert.equal(status.mmatai.execution_boundary.queue_admission_is_execution_authorization, false);
  assert.equal(status.mmti.mode, 'LEGACY_WORKLOAD_LANES');
});

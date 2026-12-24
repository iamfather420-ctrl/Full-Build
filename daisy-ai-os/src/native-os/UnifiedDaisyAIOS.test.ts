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

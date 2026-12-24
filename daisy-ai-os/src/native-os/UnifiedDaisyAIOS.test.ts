import assert from 'node:assert/strict';
import test from 'node:test';
import { getLocalInferenceRuntime } from '../../../src/inference/LocalInferenceRuntime.ts';
import { UnifiedDaisyAIOS } from './UnifiedDaisyAIOS.ts';

test('Daisy AI-OS uses the authoritative process-wide SOLVEX inference runtime', () => {
  const os = new UnifiedDaisyAIOS({ root: process.cwd() });
  assert.strictEqual(os.inference, getLocalInferenceRuntime());
  assert.strictEqual(os.agent['inference'], getLocalInferenceRuntime());
});

import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DaisyAgent } from '../src/brain/DaisyAgent.ts';
import { getLocalInferenceRuntime } from '../../src/inference/LocalInferenceRuntime.ts';

const previousBubbleDirectory = process.env.DAISY_LEARNING_BUBBLE_DIR;
const previousTenantId = process.env.DAISY_TENANT_ID;
const bubbleDirectory = mkdtempSync(path.join(tmpdir(), 'daisy-os-model-bubbles-'));

try {
  process.env.DAISY_LEARNING_BUBBLE_DIR = bubbleDirectory;
  process.env.DAISY_TENANT_ID = 'daisy-render-image-smoke';

  const runtime = getLocalInferenceRuntime();
  await runtime.probe();
  if (!runtime.canAttempt()) {
    throw new Error('BLOCKED: the pinned first-party local model is not ready for Daisy OS inference.');
  }

  const agent = new DaisyAgent(runtime);
  const result = await agent.ask('Hello Daisy. Briefly explain how the Tether Bubble routes a prompt through the paradox corpus and node registry.');
  assert.equal(result.status, 'OK');
  assert.ok(result.text?.trim(), 'Local Daisy model must produce a non-empty answer.');
  assert.equal(result.tether_context?.corpus.considered, 120);
  assert.equal(result.tether_context?.brain.canonical_nodes, 54);
  assert.equal(result.tether_context?.execution.node_execution_performed, false);
  assert.equal(result.tool_execution, 'NOT_PERFORMED');
  assert.equal(result.learning_bubble_capture.status, 'PERSISTED_WITHHELD');
  assert.equal(result.learning_bubble_capture.action, 'CREATED');
  assert.equal(result.learning_bubble_capture.version, 1);
  assert.equal(result.learning_bubble_capture.persisted, true);
  assert.equal(result.learning_bubble_capture.trainingEligibility, 'INELIGIBLE');
  assert.equal(result.learning_bubble_capture.nodeCount, 0);
  assert.equal('daisyReasoningStatus' in result.learning_bubble_capture ? result.learning_bubble_capture.daisyReasoningStatus : undefined, 'BLOCKED');

  const tenantDirectory = readdirSync(bubbleDirectory)[0];
  assert.ok(tenantDirectory);
  const bubbleFiles = readdirSync(path.join(bubbleDirectory, tenantDirectory)).filter((name) => name.endsWith('.json'));
  assert.equal(bubbleFiles.length, 1);
  const bubble = JSON.parse(readFileSync(path.join(bubbleDirectory, tenantDirectory, bubbleFiles[0]), 'utf8'));
  assert.equal(bubble.verification, 'UNREVIEWED');
  assert.equal(bubble.license_status, 'UNKNOWN');
  assert.equal(bubble.training_eligibility, 'INELIGIBLE');
  assert.equal(bubble.version, 1);
  assert.deepEqual(bubble.history, []);
  assert.deepEqual(bubble.node_ids, []);
  const capturedContent = JSON.parse(bubble.content);
  assert.equal(capturedContent.paradoxExecution.status, 'NOT_EXECUTED');
  assert.equal(capturedContent.sandboxVerification.accepted, false);
  assert.deepEqual(capturedContent.executedNodeIds, []);

  process.stdout.write(JSON.stringify({
    status: 'PASS',
    claim_scope: 'LOCAL_INFERENCE_AND_WITHHELD_CAPTURE_SMOKE_ONLY',
    model: runtime.publicStatus(),
    tether: {
      paradox_cases_considered: result.tether_context?.corpus.considered,
      functional_nodes_registered: result.tether_context?.brain.canonical_nodes,
      node_execution_performed: false,
      event_links: result.tether_context?.tether_bubble.event_links,
    },
    learning_bubble: {
      status: result.learning_bubble_capture.status,
      action: result.learning_bubble_capture.action,
      version: result.learning_bubble_capture.version,
      training_eligibility: result.learning_bubble_capture.trainingEligibility,
      executed_node_count: result.learning_bubble_capture.nodeCount,
      verification: bubble.verification,
      license_status: bubble.license_status,
      storage_durability: 'TEMPORARY_CI_DIRECTORY_ONLY',
    },
    note: 'This proves one real local-model answer and a withheld candidate capture in a temporary CI directory. It does not prove production activation, durable storage, factual accuracy, or node execution.',
  }, null, 2) + '\n');
} finally {
  if (previousBubbleDirectory === undefined) delete process.env.DAISY_LEARNING_BUBBLE_DIR;
  else process.env.DAISY_LEARNING_BUBBLE_DIR = previousBubbleDirectory;
  if (previousTenantId === undefined) delete process.env.DAISY_TENANT_ID;
  else process.env.DAISY_TENANT_ID = previousTenantId;
  rmSync(bubbleDirectory, { recursive: true, force: true });
}

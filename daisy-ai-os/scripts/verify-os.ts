import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createOsServer } from '../server.mjs';
import { DaisyAgent } from '../src/brain/DaisyAgent.ts';
import { LocalInferenceRuntime } from '../../src/inference/LocalInferenceRuntime.ts';
import type { InferenceRequest, InferenceResult } from '../../src/inference/InferenceRuntime.ts';

class TestInferenceRuntime extends LocalInferenceRuntime {
  answer = 'A test-only local answer.';
  lastMessages: InferenceRequest['messages'] = [];

  constructor() {
    super({ modelPath: '', enginePath: '', modelId: 'daisy-os-test-model', modelVersion: 'test' });
  }

  override publicStatus() {
    return { ...super.publicStatus(), ready: true, loadState: 'READY' as const };
  }

  override async generate(request: InferenceRequest): Promise<InferenceResult> {
    this.lastMessages = request.messages;
    return {
      status: 'OK',
      text: this.answer,
      runtimeId: 'daisy-os-test-runtime',
      modelId: 'daisy-os-test-model',
      modelVersion: 'test',
      durationMs: 1,
    };
  }
}

const initialBubbleDirectory = process.env.DAISY_LEARNING_BUBBLE_DIR;
process.env.DAISY_LEARNING_BUBBLE_DIR = '';
const inference = new LocalInferenceRuntime({ modelPath: '', enginePath: '' });
const { server } = createOsServer({
  apiToken: 'daisy-os-test-token',
  root: process.cwd(),
  inferenceRuntime: inference,
});

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('SERVER_ADDRESS_UNAVAILABLE');
  const base = 'http://127.0.0.1:' + address.port;

  const healthResponse = await fetch(base + '/api/os/health');
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.ok, true);

  const statusResponse = await fetch(base + '/api/os/status');
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.data.runtime.activation, 'BLOCKED');
  assert.equal(status.data.claim_scope, null);
  assert.equal(status.data.activation_gate.status, 'BLOCKED');
  assert.equal(status.data.nodes.registered, 54);
  assert.equal(status.data.nodes.live_probed, 0);
  assert.equal(status.data.nodes.status, 'REGISTERED_NOT_PROBED');
  assert.equal(status.data.paradox_corpus.required, 120);
  assert.equal(status.data.paradox_corpus.activation_receipt_available, false);
  assert.equal(status.data.inference.ready, false);
  assert.equal(status.data.learning_bubble_store.configured, false);
  assert.equal(status.data.learning_bubble_store.status, 'NOT_CONFIGURED');
  assert.equal(status.data.learning_bubble_store.durability, 'NOT_ATTESTED');

  const unauthenticated = await fetch(base + '/api/os/tool', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'node_ping', args: {} }),
  });
  assert.equal(unauthenticated.status, 401);

  const nodeResponse = await fetch(base + '/api/os/tool', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer daisy-os-test-token',
    },
    body: JSON.stringify({ tool: 'node_ping', args: {} }),
  });
  assert.equal(nodeResponse.status, 200);
  const nodeResult = await nodeResponse.json();
  assert.equal(nodeResult.data.result.registered_count, 54);
  assert.equal(nodeResult.data.result.live_probe_count, 0);
  assert.equal(nodeResult.data.result.status, 'REGISTERED_NOT_PROBED');
  assert.equal(nodeResult.data.evidence_label, 'UNVERIFIED');
  assert.equal(nodeResult.data.side_effects, 'NONE');

  const traversalResponse = await fetch(base + '/api/os/tool', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer daisy-os-test-token',
    },
    body: JSON.stringify({ tool: 'fs_list', args: { path: '../../etc' } }),
  });
  assert.equal(traversalResponse.status, 422);
  const traversal = await traversalResponse.json();
  assert.equal(traversal.data.ok, false);
  assert.match(traversal.data.message, /PATH_OUTSIDE_ROOT/);

  const askResponse = await fetch(base + '/api/os/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer daisy-os-test-token',
    },
    body: JSON.stringify({ prompt: 'Explain the node registry.' }),
  });
  assert.equal(askResponse.status, 503);
  const ask = await askResponse.json();
  assert.equal(ask.data.status, 'MODEL_UNAVAILABLE');
  assert.equal(ask.data.tool_execution, 'NOT_PERFORMED');
  assert.equal(ask.data.tether_context.corpus.considered, 120);
  assert.equal(ask.data.tether_context.brain.canonical_nodes, 54);
  assert.equal(ask.data.tether_context.execution.node_execution_performed, false);
  assert.equal(ask.data.tether_context.execution.status, 'NOT_EXECUTED_BY_TETHER_ROUTER');
  assert.equal(ask.data.tether_context.proof_boundary.status, 'NOT_PERFORMED_BY_TETHER_ROUTER');
  assert.equal(ask.data.learning_bubble_capture.status, 'NOT_PERSISTED');

  const headers = healthResponse.headers;
  assert.equal(headers.get('access-control-allow-origin'), null);
  console.log('Daisy AI OS local shell verification passed: activation blocked, no fake node liveness, read-only tools, local inference fail-closed.');
} finally {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve(undefined)));
}


const bubbleDirectory = mkdtempSync(path.join(tmpdir(), 'daisy-os-learning-bubbles-'));
const previousBubbleDirectory = process.env.DAISY_LEARNING_BUBBLE_DIR;
const previousTenantId = process.env.DAISY_TENANT_ID;
try {
  process.env.DAISY_LEARNING_BUBBLE_DIR = bubbleDirectory;
  process.env.DAISY_TENANT_ID = 'local-daisy-os-test';
  const testInference = new TestInferenceRuntime();
  const agent = new DaisyAgent(testInference);
  const prompt = 'Trace the Daisy tether bubble across paradoxes and nodes.';
  const agentResult = await agent.ask(prompt, {
    instruction: 'CANONICAL_DAISY_TEST_INSTRUCTION',
    history: [{ role: 'user', content: 'Earlier conversation context.' }],
    tenantId: 'local-daisy-os-test',
  });
  assert.equal(agentResult.status, 'OK');
  assert.equal(testInference.lastMessages[0]?.content, 'CANONICAL_DAISY_TEST_INSTRUCTION');
  assert.match(testInference.lastMessages[1]?.content ?? '', /120-paradox corpus/);
  assert.match(testInference.lastMessages[1]?.content ?? '', /54-node functional registry/);
  assert.equal(testInference.lastMessages[2]?.content, 'Earlier conversation context.');
  assert.equal(testInference.lastMessages.at(-1)?.content, prompt);
  assert.equal(agentResult.tether_context?.corpus.considered, 120);
  assert.equal(agentResult.tether_context?.brain.canonical_nodes, 54);
  assert.ok((agentResult.tether_context?.activated_paradox_ids.length ?? 0) <= 24);
  assert.ok((agentResult.tether_context?.brain.activated_node_ids.length ?? 0) <= 24);
  assert.ok((agentResult.tether_context?.tether_bubble.events.length ?? 0) <= 48);
  assert.equal(agentResult.tether_context?.execution.node_execution_performed, false);
  assert.equal(agentResult.tool_execution, 'NOT_PERFORMED');
  assert.equal(agentResult.learning_bubble_capture.status, 'PERSISTED_WITHHELD');
  assert.equal(agentResult.learning_bubble_capture.action, 'CREATED');
  assert.equal(agentResult.learning_bubble_capture.version, 1);
  assert.equal(agentResult.learning_bubble_capture.persisted, true);
  assert.equal(agentResult.learning_bubble_capture.trainingEligibility, 'INELIGIBLE');
  assert.equal(agentResult.learning_bubble_capture.nodeCount, 0);
  assert.equal('daisyReasoningStatus' in agentResult.learning_bubble_capture ? agentResult.learning_bubble_capture.daisyReasoningStatus : undefined, 'BLOCKED');

  const unchangedResult = await agent.ask(prompt);
  assert.equal(unchangedResult.learning_bubble_capture.action, 'UNCHANGED');
  assert.equal(unchangedResult.learning_bubble_capture.version, 1);
  assert.equal(unchangedResult.learning_bubble_capture.bubbleId, agentResult.learning_bubble_capture.bubbleId);

  testInference.answer = 'A revised test-only local answer.';
  const revisedResult = await agent.ask(prompt);
  assert.equal(revisedResult.learning_bubble_capture.action, 'REVISED');
  assert.equal(revisedResult.learning_bubble_capture.version, 2);
  assert.equal(revisedResult.learning_bubble_capture.bubbleId, agentResult.learning_bubble_capture.bubbleId);

  const tenantDirectory = readdirSync(bubbleDirectory)[0];
  assert.ok(tenantDirectory);
  const bubbleFiles = readdirSync(path.join(bubbleDirectory, tenantDirectory)).filter((name) => name.endsWith('.json'));
  assert.equal(bubbleFiles.length, 1);
  const bubble = JSON.parse(readFileSync(path.join(bubbleDirectory, tenantDirectory, bubbleFiles[0]), 'utf8'));
  assert.equal(bubble.verification, 'UNREVIEWED');
  assert.equal(bubble.license_status, 'UNKNOWN');
  assert.equal(bubble.training_eligibility, 'INELIGIBLE');
  assert.equal(bubble.version, 2);
  assert.equal(bubble.history.length, 1);
  assert.deepEqual(bubble.node_ids, []);
  const capturedContent = JSON.parse(bubble.content);
  assert.deepEqual(capturedContent.executedNodeIds, []);
  assert.equal(capturedContent.paradoxExecution.status, 'NOT_EXECUTED');
  assert.equal(capturedContent.sandboxVerification.accepted, false);
  assert.equal(capturedContent.daisyReasoning.status, 'BLOCKED');
  assert.equal(capturedContent.solution.answer, 'A revised test-only local answer.');
  console.log('Daisy OS tether-to-Learning-Bubble integration passed: idempotent capture, versioned revision, zero executed nodes, training ineligible.');
} finally {
  if (previousBubbleDirectory === undefined) delete process.env.DAISY_LEARNING_BUBBLE_DIR;
  else process.env.DAISY_LEARNING_BUBBLE_DIR = previousBubbleDirectory;
  if (previousTenantId === undefined) delete process.env.DAISY_TENANT_ID;
  else process.env.DAISY_TENANT_ID = previousTenantId;
  rmSync(bubbleDirectory, { recursive: true, force: true });
}
if (initialBubbleDirectory === undefined) delete process.env.DAISY_LEARNING_BUBBLE_DIR;
else process.env.DAISY_LEARNING_BUBBLE_DIR = initialBubbleDirectory;

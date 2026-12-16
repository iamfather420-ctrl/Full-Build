import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createOsServer } from '../server.mjs';
import { LocalInferenceRuntime } from '../../src/inference/LocalInferenceRuntime.ts';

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
  assert.equal(status.data.claim_scope, 'BLOCKED');
  assert.equal(status.data.activation_gate.status, 'BLOCKED');
  assert.equal(status.data.nodes.registered, 54);
  assert.equal(status.data.nodes.live_probed, 0);
  assert.equal(status.data.nodes.status, 'REGISTERED_NOT_PROBED');
  assert.equal(status.data.paradox_corpus.required, 120);
  assert.equal(status.data.paradox_corpus.activation_receipt_available, false);
  assert.equal(status.data.inference.ready, false);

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

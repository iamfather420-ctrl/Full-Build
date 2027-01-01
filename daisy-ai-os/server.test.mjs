import assert from 'node:assert/strict';
import test from 'node:test';
import { createOsServer } from './server.mjs';

const secret = 'daisy-terminal-proxy-secret-that-is-long-enough';

function snapshot() {
  return {
    os_name: 'Daisy AI OS',
    package_mode: 'APPLICATION_SHELL',
    activation_gate: { status: 'BLOCKED' },
    MMTAI: {
      name: 'Modular Multi-Track Autonomous Infrastructure',
      architecture: 'DUAL_RAIL_STORAGE_AND_RECURSIVE_PROCESSING',
      readiness: 'PARTIALLY_CONFIGURED',
      execution_boundary: { queue_admission_is_execution_authorization: false },
    },
    mmti: {
      mode: 'DUAL_TRACK_SHARED_ENGINE',
      status: 'ADMISSION_COORDINATION_ONLY',
      docker_authority: 'GUEST_RUNNER_ONLY',
      tracks: [
        { track: 'CUSTOMER_EXECUTION', queued: 2, running: 1, policy: { maxQueued: 64 } },
        { track: 'RECURSIVE_MEMORY', queued: 3, running: 0, policy: { maxQueued: 32 } },
      ],
    },
    learning_bubble_store: { configured: true, status: 'CONFIGURED_UNVERIFIED', durability: 'NOT_ATTESTED', path_exposed: '/private/path' },
    inference: { ready: false, apiKey: 'must-not-be-returned' },
    privateField: 'must-not-be-returned',
  };
}

async function withServer(os, run) {
  const { server } = createOsServer({ os, proxySecret: secret });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try { await run('http://127.0.0.1:' + address.port); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('Daisy OS status proxy requires the first-party shared secret and returns an allowlisted snapshot', async () => {
  await withServer({ status: async () => snapshot() }, async (base) => {
    const denied = await fetch(base + '/api/daisy-internal/os/status');
    assert.equal(denied.status, 401);
    const allowed = await fetch(base + '/api/daisy-internal/os/status', { headers: { 'x-daisy-proxy-key': secret } });
    assert.equal(allowed.status, 200);
    const payload = await allowed.json();
    assert.equal(payload.success, true);
    assert.equal(payload.data.MMTAI.name, 'Modular Multi-Track Autonomous Infrastructure');
    assert.equal(payload.data.MMTAI.executionAuthorized, false);
    assert.equal(payload.data.mmti.status, 'ADMISSION_COORDINATION_ONLY');
    assert.equal(payload.data.mmti.tracks.length, 2);
    assert.equal(payload.data.memory.durability, 'NOT_ATTESTED');
    assert.equal('path_exposed' in payload.data.memory, false);
    assert.equal('privateField' in payload.data, false);
    assert.equal('apiKey' in payload.data.inference, false);
  });
});

test('Daisy OS ask binds memory to the server-supplied tenant and rejects missing tenant scope', async () => {
  const calls = [];
  await withServer({
    status: async () => snapshot(),
    askForTenant: async (prompt, tenantId) => {
      calls.push({ prompt, tenantId });
      return { status: 'OK', text: 'Tenant-scoped answer', evidence_label: 'UNVERIFIED', tool_execution: 'NOT_PERFORMED', memory_recall: { status: 'AVAILABLE', count: 1, memories: [{ content: 'private memory text' }] }, tether_context: { private: true } };
    },
  }, async (base) => {
    const denied = await fetch(base + '/api/daisy-internal/os/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-daisy-proxy-key': secret },
      body: JSON.stringify({ prompt: 'Help me use SOLVEX' }),
    });
    assert.equal(denied.status, 400);
    const allowed = await fetch(base + '/api/daisy-internal/os/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-daisy-proxy-key': secret, 'x-daisy-tenant-id': 'tenant-a' },
      body: JSON.stringify({ prompt: 'Help me use SOLVEX' }),
    });
    assert.equal(allowed.status, 200);
    const payload = await allowed.json();
    assert.equal(payload.text, 'Tenant-scoped answer');
    assert.deepEqual(payload.memory_recall, { status: 'AVAILABLE', count: 1 });
    assert.equal('tether_context' in payload, false);
    assert.equal(JSON.stringify(payload).includes('private memory text'), false);
    assert.deepEqual(calls, [{ prompt: 'Help me use SOLVEX', tenantId: 'tenant-a' }]);
  });
});

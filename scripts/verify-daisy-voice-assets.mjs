import assert from 'node:assert/strict';

const base = (process.env.KINETIC_URL || 'https://solvex-kinetic-120-clone.onrender.com').replace(/\/$/, '');
const origins = [
  'https://uarefake.com',
  'https://www.uarefake.com',
  'https://uarefake.space',
  'https://www.uarefake.space',
  'capacitor://localhost',
  'ionic://localhost',
];
const runtimeFiles = ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];

async function request(path, origin, method = 'HEAD') {
  return fetch(`${base}${path}`, { method, headers: { Origin: origin }, signal: AbortSignal.timeout(30000) });
}

for (const origin of origins) {
  const response = await request('/api/daisy/voice/client', origin, 'GET');
  assert.equal(response.status, 200, `${origin}: client contract HTTP ${response.status}`);
  assert.equal(response.headers.get('access-control-allow-origin'), origin, `${origin}: incorrect CORS allow-origin`);
  const contract = await response.json();
  assert.equal(contract.ok, true, `${origin}: client contract not ready`);
  assert.equal(contract.schema, 'daisy-canonical-voice-client/v1');
  assert.equal(contract.provider, 'supertonic-3');
  assert.equal(contract.voiceId, 'F4');
  assert.equal(contract.synthesis, 'client-onnxruntime-web-wasm');
  assert.equal(contract.browserNativeTts, false);
  assert.equal(contract.fallbackVoice, null);
  assert.equal(contract.weightsReady, true, `${origin}: model weights not ready`);
  assert.ok(Array.isArray(contract.weights) && contract.weights.length >= 5, `${origin}: incomplete weight catalog`);

  const clientModule = await request(contract.clientModuleUrlPath, origin, 'GET');
  assert.equal(clientModule.status, 200, `${origin}: client module HTTP ${clientModule.status}`);
  assert.equal(clientModule.headers.get('access-control-allow-origin'), origin);
  assert.match(await clientModule.text(), /loadDaisyCanonicalVoiceClient/);

  for (const weight of contract.weights) {
    assert.equal(weight.available, true, `${origin}: missing weight ${weight.path}`);
    assert.match(weight.sha256, /^[a-f0-9]{64}$/i, `${origin}: invalid checksum for ${weight.path}`);
    const asset = await request(weight.urlPath, origin);
    assert.equal(asset.status, 200, `${origin}: ${weight.path} HTTP ${asset.status}`);
    assert.equal(asset.headers.get('access-control-allow-origin'), origin);
    assert.equal((asset.headers.get('x-checksum-sha256') || '').toLowerCase(), weight.sha256.toLowerCase(), `${origin}: checksum header mismatch for ${weight.path}`);
    assert.ok(Number(asset.headers.get('content-length')) > 0, `${origin}: empty weight ${weight.path}`);
  }

  for (const file of runtimeFiles) {
    const asset = await request(`${contract.runtime.wasmDirUrlPath}${file}`, origin);
    assert.equal(asset.status, 200, `${origin}: runtime ${file} HTTP ${asset.status}`);
    assert.equal(asset.headers.get('access-control-allow-origin'), origin);
    assert.ok(asset.headers.get('content-type'), `${origin}: runtime ${file} omitted its content type`);
  }
  console.log(`PASS ${origin}: F4 contract, ${contract.weights.length} checksum-pinned weights, client module, and ONNX Runtime assets`);
}

const blocked = await request('/api/daisy/voice/client', 'https://attacker.example', 'GET');
assert.ok(blocked.status === 401 || blocked.status === 403, `untrusted origin unexpectedly received ${blocked.status}`);
console.log('PASS untrusted origin is rejected');
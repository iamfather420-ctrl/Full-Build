import assert from 'node:assert/strict';

const base = (process.env.DAISY_OS_BASE_URL || 'https://daisy-haminja-staging.onrender.com').replace(/\/$/, '');
const timeout = { signal: AbortSignal.timeout(30000) };

const healthResponse = await fetch(`${base}/healthz`, timeout);
assert.equal(healthResponse.status, 200, `Daisy OS liveness HTTP ${healthResponse.status}`);
const health = await healthResponse.json();
assert.equal(health.status, 'ok', 'Daisy OS liveness payload is not healthy');

const readinessResponse = await fetch(`${base}/readyz`, timeout);
let readiness;
try { readiness = await readinessResponse.json(); } catch { throw new Error(`Daisy OS readiness returned non-JSON HTTP ${readinessResponse.status}`); }
const report = {
  service: 'daisy-haminja-staging',
  health: health.status,
  readinessHttpStatus: readinessResponse.status,
  readiness: {
    status: readiness.status,
    database: readiness.database,
    model: readiness.model,
    inferenceEngine: readiness.inferenceEngine,
    localInferenceMemory: readiness.localInferenceMemory,
  },
};
console.log(JSON.stringify(report, null, 2));
if (readinessResponse.status !== 200 || readiness.status !== 'ready') {
  console.warn('DAISY_OS_NOT_READY: liveness is up, but the readiness contract is not satisfied. This diagnostic does not authorize chat, tool use, or software execution.');
} else {
  console.log('PASS Daisy OS upstream readiness: database connected, pinned model verified, inference engine executable');
}

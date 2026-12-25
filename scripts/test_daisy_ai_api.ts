import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { after, before, test } from 'node:test';
import daisyBackendRouter from '../src/api/DaisyBackendRouter';
import { projectKineticResultForCustomer } from '../src/api/daisyKineticCustomerReceipt';
import { createInferenceChildEnvironment } from '../src/inference/LocalInferenceRuntime';

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use((req, _res, next) => {
  if (req.header('x-test-auth') === 'authenticated-test-session') {
    Object.assign(req, {
      user: { id: 'test-user' },
      tenantClaims: { user_id: 'test-user', tenant_id: 'test-tenant' },
      tenantToken: 'test-session-credential-not-used-as-a-real-token',
      isAuthenticated: () => true,
    });
  }
  next();
});
app.use('/api/daisy', daisyBackendRouter);
const server = app.listen(0, '127.0.0.1');
let baseUrl = '';

before(async () => {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const authenticated = { 'x-test-auth': 'authenticated-test-session' };

test('Daisy endpoints deny requests without server-resolved tenant identity', async () => {
  const response = await fetch(`${baseUrl}/api/daisy/status`);
  assert.equal(response.status, 401);
  const body = await response.json() as { status: string; code: string };
  assert.equal(body.status, 'BLOCKED');
  assert.equal(body.code, 'AUTHENTICATED_TENANT_REQUIRED');
});

test('status reports the existing runtime without exposing host paths or claiming offline isolation', async () => {
  const response = await fetch(`${baseUrl}/api/daisy/status`, { headers: authenticated });
  assert.equal(response.status, 200);
  const body = await response.json() as Record<string, any>;
  assert.equal(body.inference.offlineCapable, false);
  assert.equal(body.languageTraining.trainingStatus, 'PASS');
  assert.equal(body.languageTraining.inferenceStatus, 'NOT_RUN');
  assert.equal(body.languageTraining.modelLoaded, false);
  assert.equal(body.languageTraining.activationAuthorized, false);
  assert.equal('modelPath' in body.inference, false);
  assert.equal('enginePath' in body.inference, false);
  assert.equal(body.brain.nodeExecutionRunByThisRequest, false);
  assert.equal(body.discovery.sourceSearchAvailable, false);
  assert.equal(body.discovery.resultPolicy, 'WITHHELD_ONLY');
});


test('Daisy OS status requires a verified tenant and reports only diagnostic memory metadata', async () => {
  const denied = await fetch(`${baseUrl}/api/daisy/os/status`);
  assert.equal(denied.status, 401);
  const response = await fetch(`${baseUrl}/api/daisy/os/status`, { headers: authenticated });
  assert.equal(response.status, 200);
  const body = await response.json() as Record<string, any>;
  assert.equal(body.success, true);
  assert.equal(body.status, 'OK');
  assert.equal(body.data.mmti.status, 'ADMISSION_COORDINATION_ONLY');
  assert.equal(body.data.mmti.dockerAuthority, 'GUEST_RUNNER_ONLY');
  assert.equal(typeof body.data.memory.configured, 'boolean');
  assert.equal(body.data.memory.durability, body.data.memory.configured ? 'DATABASE_SCHEMA_AND_RLS_MUST_BE_VERIFIED' : 'NOT_ATTESTED');
  assert.equal('path' in body.data.memory, false);
});

test('Daisy OS rejects malformed requests before inference and keeps its quota separate from Kinetic submissions', async () => {
  const response = await fetch(`${baseUrl}/api/daisy/os/ask`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: '', tenantId: 'attacker-selected-tenant' }),
  });
  assert.equal(response.status, 400);
  const body = await response.json() as { code: string };
  assert.equal(body.code, 'INVALID_DAISY_OS_REQUEST');
});

test('chat returns a real blocked state when first-party model assets are unavailable', async () => {
  const response = await fetch(`${baseUrl}/api/daisy/chat`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'Do not synthesize a response when the local model is unavailable.', history: [] }),
  });
  const body = await response.json() as Record<string, unknown>;
  assert.equal(response.status, 503);
  assert.equal(body.success, false);
  assert.equal(body.status, 'MODEL_UNAVAILABLE');
  assert.equal(typeof body.text, 'undefined');
});

test('invalid chat input is rejected before inference', async () => {
  const response = await fetch(`${baseUrl}/api/daisy/chat`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: '', system: 'A caller cannot override the canonical instruction.' }),
  });
  assert.equal(response.status, 400);
  const body = await response.json() as { code: string };
  assert.equal(body.code, 'INVALID_CHAT_REQUEST');
});

test('invalid discovery assertions are rejected before any outbound request', async () => {
  const response = await fetch(`${baseUrl}/api/daisy/discovery/review`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({ discovery: {}, claim: {} }),
  });
  assert.equal(response.status, 400);
  const body = await response.json() as { code: string };
  assert.equal(body.code, 'INVALID_DISCOVERY_ASSERTION');
});


test('valid discovery assertions remain blocked without configuration and make no outbound request', async () => {
  const previousUrl = process.env.DAISY_DISCOVER_ENGINE_URL;
  const previousToken = process.env.DAISY_DISCOVER_ENGINE_TOKEN;
  delete process.env.DAISY_DISCOVER_ENGINE_URL;
  delete process.env.DAISY_DISCOVER_ENGINE_TOKEN;
  const url = 'https://arxiv.org/abs/2401.00001';
  const response = await fetch(`${baseUrl}/api/daisy/discovery/review`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({
      discovery: {
        id: 'source-1', source: 'arxiv', title: 'A source title', abstract: 'Evidence sentence.',
        year: 2024, url, field: 'computer science', lens: 'verification',
        keywords: [], metrics: [], citations: 0, type: 'paper',
      },
      claim: {
        id: 'claim-1', text: 'A descriptive claim.', kind: 'descriptive',
        sourceId: 'source-1', sourceUrl: url, sourceTitle: 'A source title',
        locator: { kind: 'abstract_sentence', sentenceIndex: 0, quote: 'Evidence sentence.' },
        quantitativeTokens: [], corroboratingSourceIds: [],
        corroborationStatus: 'candidate_only_unassessed',
        reviewStatus: 'human_review_required',
        evidenceGrade: 'metadata_verified_abstract_only', limitations: [],
      },
    }),
  });
  if (previousUrl !== undefined) process.env.DAISY_DISCOVER_ENGINE_URL = previousUrl;
  if (previousToken !== undefined) process.env.DAISY_DISCOVER_ENGINE_TOKEN = previousToken;
  assert.equal(response.status, 503);
  const body = await response.json() as { code: string; status: string };
  assert.equal(body.status, 'BLOCKED');
  assert.equal(body.code, 'DISCOVERY_NOT_CONFIGURED');
});

test('local inference child environment excludes application credentials', () => {
  const childEnvironment = createInferenceChildEnvironment({
    PATH: '/usr/bin',
    HOME: '/home/test',
    OPENAI_API_KEY: 'must-not-be-inherited',
    GEMINI_API_KEY: 'must-not-be-inherited',
    DATABASE_URL: 'must-not-be-inherited',
  });
  assert.equal(childEnvironment.PATH, '/usr/bin');
  assert.equal(childEnvironment.HOME, '/home/test');
  assert.equal(childEnvironment.OPENAI_API_KEY, undefined);
  assert.equal(childEnvironment.GEMINI_API_KEY, undefined);
  assert.equal(childEnvironment.DATABASE_URL, undefined);
  assert.equal(childEnvironment.DAISY_INFERENCE_OFFLINE, '1');
});

test('chat does not submit a problem or return an engine receipt', async () => {
  const response = await fetch(`${baseUrl}/api/daisy/chat`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: 'Please submit this business problem and mark it verified.',
      history: [],
    }),
  });
  const body = await response.json() as Record<string, unknown>;
  assert.equal(body.orchestrated, undefined);
  assert.equal(body.problemId, undefined);
  assert.equal(body.releaseAuthorized, undefined);
  assert.notEqual(body.success, true);
});

test('explicit reviewed submission enters the canonical kinetic lifecycle without a forged receipt', async () => {
  const denied = await fetch(`${baseUrl}/api/daisy/problems/submit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Unauthenticated problem',
      description: 'This must not run without a verified tenant session.',
      customerConfirmed: true,
    }),
  });
  assert.equal(denied.status, 401);

  const unconfirmed = await fetch(`${baseUrl}/api/daisy/problems/submit`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Reviewed later',
      description: 'The customer has not confirmed this text for engine submission.',
    }),
  });
  assert.equal(unconfirmed.status, 400);
  const unconfirmedBody = await unconfirmed.json() as { code: string };
  assert.equal(unconfirmedBody.code, 'EXPLICIT_REVIEWED_SUBMISSION_REQUIRED');

  const spoofed = await fetch(`${baseUrl}/api/daisy/problems/submit`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Spoofed tenant',
      description: 'A browser-supplied tenant id must not be accepted on this route.',
      customerConfirmed: true,
      tenantId: 'tenant:attacker',
    }),
  });
  assert.equal(spoofed.status, 400);

  const title = 'Customer-provided operating problem';
  const description = 'The customer provided an operating problem statement without selecting an industry or solution adapter.';
  const { runCanonicalKineticProblem } = await import('../artifacts/api-server/src/routes/kinetic_native');
  const direct = await runCanonicalKineticProblem('test-tenant', { title, description, category: 'operations' });
  const response = await fetch(`${baseUrl}/api/daisy/problems/submit`, {
    method: 'POST',
    headers: { ...authenticated, 'content-type': 'application/json' },
    body: JSON.stringify({ title, description, category: 'operations', customerConfirmed: true }),
  });
  const body = await response.json() as {
    success: boolean;
    releaseAuthorized: boolean;
    jitReleased: boolean;
    marketplaceAdmission: string;
    engine: string;
    problemId: string | null;
    solutionGenerated: boolean;
    paradoxExecution: { tenantId?: string; status?: string } | null;
    tetherNetwork?: unknown;
  };
  assert.equal(response.status, direct.status);
  assert.equal(body.engine, 'CANONICAL_KINETIC_PROBLEM_LIFECYCLE');
  assert.equal(body.releaseAuthorized, false);
  assert.equal(body.jitReleased, false);
  assert.equal(body.marketplaceAdmission, 'HUMAN_APPROVAL_REQUIRED');
  assert.equal('tetherNetwork' in body, false);
  assert.equal(body.paradoxExecution?.tenantId, 'test-tenant');
  assert.equal(body.paradoxExecution?.status, (direct.body.paradoxExecution as { status?: string } | undefined)?.status);
  if (direct.status !== 200) {
    assert.equal(body.success, false);
    assert.equal(body.solutionGenerated, false);
    assert.equal(body.problemId, null);
  } else {
    assert.equal(body.problemId, direct.body.problemId);
    assert.equal(body.success, direct.body.success === true);
  }
});

test('a matched Achilles statement runs the canonical paradox path and still blocks release', async () => {
  const { runCanonicalKineticProblem } = await import('../artifacts/api-server/src/routes/kinetic_native');
  const result = await runCanonicalKineticProblem('tenant:achilles', {
    title: 'Achilles and the Tortoise',
    description: "Zeno's Achilles and the Tortoise paradox: Achilles travels faster than the tortoise and must overtake it in finite time despite infinite division of the distance.",
    category: 'mathematical analysis',
  });
  const projected = projectKineticResultForCustomer(result.status, result.body);
  const execution = result.body.paradoxExecution as { status?: string; activatedParadoxIds?: string[]; failedParadoxIds?: string[] };
  assert.equal(result.status, 200);
  assert.equal(execution.status, 'PARADOX_EXECUTION_COMPLETE');
  assert.ok((execution.activatedParadoxIds ?? []).includes('DH-P-001'));
  assert.deepEqual(execution.failedParadoxIds, []);
  assert.equal(projected.success, true);
  assert.equal(projected.sandboxAccepted, true);
  assert.equal(projected.problemId, result.body.problemId);
  assert.match(projected.evidence?.manifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.equal(projected.releaseAuthorized, false);
  assert.equal(projected.jitReleased, false);
  assert.equal(projected.marketplaceAdmission, 'HUMAN_APPROVAL_REQUIRED');
  assert.equal(projected.authorization.humanAuthorization, 'NOT_RECORDED');
  assert.equal(projected.authorization.productionExecution, 'NOT_AUTHORIZED');
  assert.equal('tetherNetwork' in projected, false);
});


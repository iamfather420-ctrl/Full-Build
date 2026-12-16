import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { BuildLedger } from '../dipstick/BuildLedger.ts';
import { runTetherNetwork } from '../../artifacts/api-server/src/lib/tether-network.ts';
import { buildTetherInferenceContext, hasUsableLocalPlan, routeModelCompletionToBrainPlanner, runUnifiedScenario } from './DaisyEcosystem.ts';

const token = 'discovery-test-token-32-characters-min';

function startDiscoverEngine(): Promise<{ url: string; stop: () => void }> {
  const root = process.env.DISCOVER_ENGINE_DIR;
  if (!root) throw new Error('DISCOVER_ENGINE_DIR must point at a checkout of iamfather420-ctrl/Discover-Engine.');
  const child = spawn('npx', ['tsx', 'main.ts'], {
    cwd: `${root}/invention-service`,
    env: { ...process.env, PORT: '0', DISCOVERY_API_TOKEN: token, MONGO_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  child.unref();
  return new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error(log || 'Discover-Engine did not start')), 20_000);
    child.stdout?.on('data', (chunk) => {
      log += chunk.toString();
      const match = log.match(/ready port=(\d+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve({
        url: `http://127.0.0.1:${match[1]}`,
        stop: () => {
          try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
        },
      });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Discover-Engine exited ${code}: ${log}`));
    });
  });
}

test('Daisy calls Discover-Engine, blocks the language model, and trains only the reference MLP', async () => {
  BuildLedger.resetForTest();
  const engine = await startDiscoverEngine();
  try {
    const result = await runUnifiedScenario('Verify the reference build and do not invent a GPU result.', {
      baseUrl: engine.url,
      token,
      body: {
        discovery: {
          id: 'src-1', source: 'arxiv', title: 'A note', abstract: 'The measured loss fell by 2%.',
          year: 2024, url: 'https://arxiv.org/abs/2401.00001', field: 'test', lens: 'core', keywords: [],
          metrics: [], citations: 0, type: 'preprint', sourceVerification: 'verified_metadata',
        },
        claim: {
          id: 'claim-1', text: 'The measured loss fell by 2%.', kind: 'numeric', sourceId: 'src-1',
          sourceUrl: 'https://arxiv.org/abs/2401.00001', sourceTitle: 'A note',
          locator: { kind: 'abstract_sentence', sentenceIndex: 0, quote: 'The measured loss fell by 2%.' },
          quantitativeTokens: ['2%'], corroboratingSourceIds: [], corroborationStatus: 'candidate_only_unassessed',
          reviewStatus: 'human_review_required', evidenceGrade: 'metadata_verified_abstract_only', limitations: [],
        },
      },
    });
    assert.equal(result.discovery?.publishable, false);
    assert.equal(result.discovery?.reviewStatus, 'HUMAN_REVIEW_REQUIRED');
    assert.equal(result.languageModelReady, false);
    assert.equal(result.steps.find((step) => step.step === 'language-model-plan')?.status, 'BLOCKED');
    assert.equal(result.steps.find((step) => step.step === 'model-to-brain-planner')?.status, 'BLOCKED');
    assert.equal(result.steps.find((step) => step.step === 'tether-event-network')?.status, 'COMPLETED');
    assert.match(result.steps.find((step) => step.step === 'tether-event-network')?.detail ?? '', /120 paradox records.*54/);
    assert.equal(result.steps.find((step) => step.step === 'node-dn-01')?.status, 'COMPLETED');
    assert.equal(result.steps.find((step) => step.step === 'learning-bubble')?.status, 'WITHHELD');
    assert.equal(result.steps.find((step) => step.step === 'gpu-worker')?.status, 'BLOCKED');
    assert.equal(result.parameterCount, 33);
    assert.match(result.artifactSha256 ?? '', /^[a-f0-9]{64}$/);
    assert.equal(BuildLedger.current(), null);
  } finally {
    engine.stop();
  }
});


test('Daisy accepts only a non-empty successful local inference result after runtime readiness', () => {
  assert.equal(hasUsableLocalPlan({ status: 'OK', text: 'A real local plan.' }, true), true);
  assert.equal(hasUsableLocalPlan({ status: 'OK', text: '   ' }, true), false);
  assert.equal(hasUsableLocalPlan({ status: 'MODEL_UNAVAILABLE' }, false), false);
  assert.equal(hasUsableLocalPlan({ status: 'COMPLETED', text: 'legacy status is not valid' }, true), false);
  assert.equal(hasUsableLocalPlan({ status: 'OK', text: 'A plan.' }, false), false);
});

test('a successful local model completion reaches DN-43 without granting execution authority', async () => {
  let receivedNode = '';
  let receivedGoal = '';
  const result = await routeModelCompletionToBrainPlanner(
    { status: 'OK', text: 'Break the objective into reviewable steps.' },
    true,
    async (nodeId, payload) => {
      receivedNode = nodeId;
      receivedGoal = String(payload?.goal ?? '');
      return { status: 'SUCCESS', evidence: { goal_decomposition_executed: true } };
    },
  );
  assert.equal(receivedNode, 'DN-43');
  assert.equal(receivedGoal, 'Break the objective into reviewable steps.');
  assert.equal(result.status, 'COMPLETED');
  assert.match(result.detail, /not execution authorization/i);
});

test('blocked or unready local inference never reaches DN-43', async () => {
  let invoked = false;
  const result = await routeModelCompletionToBrainPlanner(
    { status: 'MODEL_UNAVAILABLE' },
    false,
    async () => {
      invoked = true;
      return { status: 'SUCCESS', evidence: { goal_decomposition_executed: true } };
    },
  );
  assert.equal(invoked, false);
  assert.equal(result.status, 'BLOCKED');
});


test('DN-43 planner failures and exceptions remain blocked', async () => {
  const rejected = await routeModelCompletionToBrainPlanner(
    { status: 'OK', text: 'A valid local plan.' },
    true,
    async () => ({ status: 'FAIL_CLOSED', evidence: { goal_decomposition_executed: false } }),
  );
  assert.equal(rejected.status, 'BLOCKED');

  const thrown = await routeModelCompletionToBrainPlanner(
    { status: 'OK', text: 'A valid local plan.' },
    true,
    async () => { throw new Error('planner unavailable'); },
  );
  assert.equal(thrown.status, 'BLOCKED');
  assert.match(thrown.detail, /failed closed/i);
});


test('the local model receives only problem-conditioned 120/54 Tether routing context', () => {
  const tether = runTetherNetwork({
    title: 'Achilles and the Tortoise',
    description: "Zeno's Achilles and the Tortoise paradox: Achilles travels faster than the tortoise and must overtake it in finite time despite infinite division of the distance.",
    category: 'mathematical analysis',
  });
  const context = buildTetherInferenceContext(tether);
  assert.equal(context.corpus.considered, 120);
  assert.equal(context.corpus.composition.dfrl, 88);
  assert.equal(context.corpus.composition.dh, 32);
  assert.ok(context.activatedParadoxes.length > 0);
  assert.ok(context.activatedNodes.some((node) => node.id === 'DN-48'));
  assert.ok(context.eventLinks.some((event) => event.to === 'DN-48'));
  assert.match(context.semantics, /NOT_FACTUAL_EVIDENCE, PROOF, OR NODE_EXECUTION/);
});

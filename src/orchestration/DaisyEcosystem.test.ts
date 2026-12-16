import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { BuildLedger } from '../dipstick/BuildLedger.ts';
import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData.ts';
import { DH_BOOTSTRAP_PARADOXES } from '../paradoxes/DHBootstrapParadoxRegistry.ts';
import { runUnifiedScenario } from './DaisyEcosystem.ts';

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
    assert.equal(result.steps.find((step) => step.step === 'tether-graph')?.status, 'BLOCKED');
    assert.equal(result.steps.find((step) => step.step === 'learning-bubble-120-tether-contract')?.status, 'BLOCKED');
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

test('validated 120 tether bindings are persisted on the Learning Bubble without authorizing training', async () => {
  BuildLedger.resetForTest();
  const directory = await mkdtemp(path.join(tmpdir(), 'daisy-120-tether-contract-'));
  const activeCommit = 'a'.repeat(40);
  const synapseManifestRaw = JSON.stringify({
    expectedSynapses: 120,
    synapses: Array.from({ length: 120 }, (_, index) => ({ id: `SYN-${String(index + 1).padStart(3, '0')}` })),
  });
  const synapseManifest = JSON.parse(synapseManifestRaw) as { synapses: Array<{ id: string }> };
  const dfrl = REAL_88_PARADOX_REGISTRY.map((entry) => entry.code);
  const dh = DH_BOOTSTRAP_PARADOXES.map((entry) => entry.code);
  const learningManifest = {
    schemaVersion: '1.0.0',
    nodeRegistryCount: 54,
    expectedTethers: 120,
    dfrlContractCount: 88,
    dhContractCount: 32,
    sourceCommitSha: activeCommit,
    synapseManifestSha256: createHash('sha256').update(synapseManifestRaw).digest('hex'),
    tethers: Array.from({ length: 120 }, (_, index) => {
      const dfrlBinding = index < 88;
      return {
        tetherIndex: index + 1,
        tetherId: `TETHER-${String(index + 1).padStart(3, '0')}`,
        synapseId: synapseManifest.synapses[index].id,
        sourceNodeId: 'DN-01',
        targetNodeId: 'DN-02',
        contractDomain: dfrlBinding ? 'DFRL' : 'DH',
        contractId: dfrlBinding ? dfrl[index] : dh[index - 88],
        evidencePolicy: 'WITHHELD_ONLY',
        executionAuthorized: false,
        weightBindingState: 'UNBOUND',
      };
    }),
  };
  const learningManifestPath = path.join(directory, 'learning-bubble.json');
  const synapseManifestPath = path.join(directory, 'synapses.json');
  await Promise.all([
    writeFile(learningManifestPath, JSON.stringify(learningManifest), 'utf8'),
    writeFile(synapseManifestPath, synapseManifestRaw, 'utf8'),
  ]);

  const keys = ['DAISY_LEARNING_BUBBLE_MANIFEST', 'DAISY_SYNAPSE_MANIFEST', 'SOLVEX_SOURCE_COMMIT'];
  const previous = new Map<string, string | undefined>();
  for (const key of keys) previous.set(key, process.env[key]);
  process.env.DAISY_LEARNING_BUBBLE_MANIFEST = learningManifestPath;
  process.env.DAISY_SYNAPSE_MANIFEST = synapseManifestPath;
  process.env.SOLVEX_SOURCE_COMMIT = activeCommit;
  try {
    const result = await runUnifiedScenario('Persist the validated tether bindings without authorizing learning.');
    assert.equal(result.steps.find((step) => step.step === 'learning-bubble-120-tether-contract')?.status, 'COMPLETED');
    const bubbleStep = result.steps.find((step) => step.step === 'learning-bubble');
    assert.equal(bubbleStep?.status, 'WITHHELD');
    assert.match(bubbleStep?.detail ?? '', /120 validated tether references/);
    assert.match(bubbleStep?.detail ?? '', /INELIGIBLE/);
  } finally {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

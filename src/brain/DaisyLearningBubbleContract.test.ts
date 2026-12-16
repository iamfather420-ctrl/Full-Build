import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { validateLearningBubbleManifest, type LearningBubbleManifest } from './DaisyLearningBubbleContract';
import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData';
import { DH_BOOTSTRAP_PARADOXES } from '../paradoxes/DHBootstrapParadoxRegistry';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const activeCommit = 'a'.repeat(40);
const synapseManifest = {
  expectedSynapses: 120,
  synapses: Array.from({ length: 120 }, (_, index) => ({ id: `SYN-${String(index + 1).padStart(3, '0')}` })),
};
const synapseManifestRaw = JSON.stringify(synapseManifest);

function validManifest(): LearningBubbleManifest {
  const dfrl = REAL_88_PARADOX_REGISTRY.map((entry) => entry.code);
  const dh = DH_BOOTSTRAP_PARADOXES.map((entry) => entry.code);
  return {
    schemaVersion: '1.0.0',
    nodeRegistryCount: 54,
    expectedTethers: 120,
    dfrlContractCount: 88,
    dhContractCount: 32,
    sourceCommitSha: activeCommit,
    synapseManifestSha256: hash(synapseManifestRaw),
    tethers: Array.from({ length: 120 }, (_, index) => {
      const isDfrl = index < 88;
      return {
        tetherIndex: index + 1,
        tetherId: `TETHER-${String(index + 1).padStart(3, '0')}`,
        synapseId: synapseManifest.synapses[index].id,
        sourceNodeId: 'DN-01',
        targetNodeId: 'DN-02',
        contractDomain: isDfrl ? 'DFRL' as const : 'DH' as const,
        contractId: isDfrl ? dfrl[index] : dh[index - 88],
        evidencePolicy: 'WITHHELD_ONLY' as const,
        executionAuthorized: false as const,
        weightBindingState: 'UNBOUND' as const,
      };
    }),
  };
}

const context = { activeSourceCommitSha: activeCommit, synapseManifestRaw };

test('accepts complete, source-pinned 54-node / 120-tether / 88+32 binding', () => {
  const result = validateLearningBubbleManifest(validManifest(), context);
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.equal(result.nodeCount, 54);
  assert.equal(result.tetherCount, 120);
  assert.equal(result.synapseCount, 120);
});

test('rejects missing, duplicate, or out-of-order tether bindings', () => {
  const manifest = validManifest();
  manifest.tethers[119].tetherIndex = 119;
  manifest.tethers[119].tetherId = 'TETHER-119';
  const result = validateLearningBubbleManifest(manifest, context);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('tetherIndex')));
  assert.ok(result.errors.some((error) => error.includes('must be named TETHER-120')));
});

test('rejects incorrect DFRL/DH partition and contract-domain mismatch', () => {
  const manifest = validManifest();
  manifest.tethers[88].contractDomain = 'DFRL';
  manifest.tethers[88].contractId = REAL_88_PARADOX_REGISTRY[0].code;
  const result = validateLearningBubbleManifest(manifest, context);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('domain DH')));
  assert.ok(result.errors.some((error) => error.includes('DH-P-001')));
});

test('rejects unknown nodes, duplicate synapses, and self-tethers', () => {
  const manifest = validManifest();
  manifest.tethers[0].sourceNodeId = 'DN-99';
  manifest.tethers[1].synapseId = manifest.tethers[0].synapseId;
  manifest.tethers[2].targetNodeId = manifest.tethers[2].sourceNodeId;
  const result = validateLearningBubbleManifest(manifest, context);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('unknown source node')));
  assert.ok(result.errors.some((error) => error.includes('Duplicate synapse binding')));
  assert.ok(result.errors.some((error) => error.includes('self-tether')));
});

test('rejects source commit or exact synapse-manifest hash mismatch', () => {
  const manifest = validManifest();
  const stale = validateLearningBubbleManifest(manifest, { ...context, activeSourceCommitSha: 'b'.repeat(40) });
  assert.equal(stale.valid, false);
  assert.ok(stale.errors.some((error) => error.includes('active source commit')));
  const tampered = validateLearningBubbleManifest(manifest, { ...context, synapseManifestRaw: synapseManifestRaw + ' ' });
  assert.equal(tampered.valid, false);
  assert.ok(tampered.errors.some((error) => error.includes('exact loaded synapse manifest bytes')));
});

test('never accepts execution authorization or evidence promotion', () => {
  const manifest = validManifest();
  const unsafe = { ...manifest, tethers: manifest.tethers.map((tether, index) => index === 0
    ? { ...tether, executionAuthorized: true, evidencePolicy: 'MODEL_VERIFIED' }
    : tether) };
  const result = validateLearningBubbleManifest(unsafe, context);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('executionAuthorized')));
  assert.ok(result.errors.some((error) => error.includes('WITHHELD_ONLY')));
});

test('rejects malformed synapse manifest records without throwing', () => {
  const malformed = JSON.stringify({
    expectedSynapses: 120,
    synapses: [null, ...synapseManifest.synapses.slice(1)],
  });
  const result = validateLearningBubbleManifest(validManifest(), {
    activeSourceCommitSha: activeCommit,
    synapseManifestRaw: malformed,
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('exact loaded synapse manifest bytes')));
  assert.ok(result.errors.some((error) => error.includes('non-empty and unique')));
});

test('rejects VERIFIED_ARTIFACT until a separate signed evaluation receipt exists', () => {
  const manifest = validManifest();
  const unsafe = {
    ...manifest,
    tethers: manifest.tethers.map((tether, index) => index === 0
      ? { ...tether, weightBindingState: 'VERIFIED_ARTIFACT' }
      : tether),
  };
  const result = validateLearningBubbleManifest(unsafe, context);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('weightBindingState')));
});

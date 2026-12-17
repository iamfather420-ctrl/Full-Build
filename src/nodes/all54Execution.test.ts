import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { DurableStore } from '../database/DurableStore';
import { SolutionPipeline } from '../solutions/SolutionPipeline';
import { DaisySubsystemExecutors } from './DaisySubsystemExecutors.ts';

test('every canonical node is executed and fiat settlement stays prohibited', async () => {
  // Explicitly initialize the canonical source fixture before the DN-11 regression.
  // In this isolated workflow there is no earlier enterprise test to bootstrap it.
  SolutionPipeline.getInstance();
  const canonical = DurableStore.getInstance().getState().solutions['DH-S-001'];
  assert.ok(canonical?.implementation_source, 'the canonical source fixture must be present');
  assert.equal(
    createHash('sha256').update(canonical.implementation_source).digest('hex'),
    canonical.implementation_hash,
    'the canonical source fixture must be hash-bound'
  );
  const report = await new DaisySubsystemExecutors().executeAll54Nodes();
  const ids = report.results.map((node) => node.node_id);
  assert.deepEqual(ids, Array.from({ length: 54 }, (_, index) => `DN-${String(index + 1).padStart(2, '0')}`));
  assert.equal(report.total, 54);
  assert.equal(report.success + report.fail_closed + report.provider_required + report.prohibited_blocked, 54);
  assert.equal(report.results.find((node) => node.node_id === 'DN-36')?.status, 'PROHIBITED_BLOCKED');
  assert.equal(report.results.find((node) => node.node_id === 'DN-01')?.status, 'SUCCESS');
  assert.equal(report.results.find((node) => node.node_id === 'DN-54')?.status, 'SUCCESS');
  const dn06 = report.results.find((node) => node.node_id === 'DN-06');
  assert.equal(dn06?.evidence.ledger_type, 'LINEAR_HASH_CHAIN_NOT_MERKLE');
  assert.equal(dn06?.evidence.signed, false);

  // Provider availability differs between the isolated and full CI contexts.
  // Assert the invariant: an explicitly identified external dependency is
  // PROVIDER_REQUIRED; otherwise an incomplete local proof remains FAIL_CLOSED.
  // Neither state is a verified proof or authorization to release.
  const dn11 = report.results.find((node) => node.node_id === 'DN-11');
  const dn11ProviderRequired = dn11?.evidence.external_provider_required === true;
  assert.equal(dn11?.status, dn11ProviderRequired ? 'PROVIDER_REQUIRED' : 'FAIL_CLOSED');
  assert.equal(dn11?.evidence.source_bound, true);
  assert.equal(dn11?.evidence.proof_bundle_verified, false);
  if (dn11ProviderRequired) {
    assert.equal(typeof dn11?.evidence.provider_blocker, 'string');
    assert.ok(dn11?.evidence.provider_blocker.length > 0);
  } else {
    assert.equal(dn11?.evidence.provider_blocker, null);
  }

  const dn05 = report.results.find((node) => node.node_id === 'DN-05');
  const dn05ProviderRequired = dn05?.evidence.external_provider_required === true;
  assert.equal(dn05?.status, dn05ProviderRequired ? 'PROVIDER_REQUIRED' : 'FAIL_CLOSED');
  assert.equal(dn05?.evidence.proof_integrity_verified, false);
  assert.equal(dn05?.evidence.public_audit_token_present, false);

  const dn29 = report.results.find((node) => node.node_id === 'DN-29');
  const dn29ProviderRequired = dn29?.evidence.external_provider_required === true;
  assert.equal(dn29?.status, dn29ProviderRequired ? 'PROVIDER_REQUIRED' : 'FAIL_CLOSED');
  assert.equal(dn29?.evidence.proof_bundle_integrity_verified, false);

  const dn07 = report.results.find((node) => node.node_id === 'DN-07');
  assert.equal(dn07?.status, 'PROVIDER_REQUIRED',
    'local tamper detection must not be represented as cross-restart durability');
  assert.equal(dn07?.evidence.durable_across_restart_verified, false);
  assert.equal(dn07?.evidence.persistence_provider_required, true);
});

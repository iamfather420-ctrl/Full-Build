import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DaisySubsystemExecutors } from './DaisySubsystemExecutors.ts';

test('every canonical node is executed and fiat settlement stays prohibited', async () => {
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
  const dn11 = report.results.find((node) => node.node_id === 'DN-11');
  assert.equal(dn11?.status, 'PROVIDER_REQUIRED',
    'a source-bound local pipeline that reaches an unavailable independent Stage 14 oracle must preserve the provider boundary');
  assert.equal(dn11?.evidence.source_bound, true,
    'the fixture contains source bytes matching the stored implementation hash');
  assert.equal(dn11?.evidence.external_provider_required, true,
    'the local pipeline must preserve the explicit external Stage 14 provider requirement');
  assert.ok(dn11?.evidence.provider_blocker,
    'the provider-required result must carry the actual Stage 14 blocker');
  assert.equal(dn11?.evidence.proof_bundle_verified, false);
  const dn05 = report.results.find((node) => node.node_id === 'DN-05');
  assert.equal(dn05?.status, 'PROVIDER_REQUIRED',
    'a source-bound partial proof must remain blocked on independent-oracle trust, not be mistaken for verification');
  assert.equal(dn05?.evidence.proof_integrity_verified, false);
  assert.equal(dn05?.evidence.public_audit_token_present, false);
  assert.equal(dn05?.evidence.external_provider_required, true);
  const dn29 = report.results.find((node) => node.node_id === 'DN-29');
  assert.equal(dn29?.status, 'PROVIDER_REQUIRED',
    'the source-bound partial solution must remain withheld until the independent oracle provider is configured');
  assert.equal(dn29?.evidence.external_provider_required, true);
  assert.equal(dn29?.evidence.proof_bundle_integrity_verified, false);
  const dn07 = report.results.find((node) => node.node_id === 'DN-07');
  assert.equal(dn07?.status, 'PROVIDER_REQUIRED',
    'local tamper detection must not be represented as cross-restart durability');
  assert.equal(dn07?.evidence.durable_across_restart_verified, false);
  assert.equal(dn07?.evidence.persistence_provider_required, true);
});

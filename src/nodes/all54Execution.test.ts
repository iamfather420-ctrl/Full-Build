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
  const dn11 = report.results.find((node) => node.node_id === 'DN-11');
  assert.ok(dn11?.status === 'FAIL_CLOSED' || dn11?.status === 'PROVIDER_REQUIRED',
    'DN-11 must either fail closed before the external gate or report the unmet provider dependency when that gate is reached');
  assert.equal(dn11?.evidence.source_bound, true,
    'the canonical source fixture is present and its hash is bound');
  assert.equal(dn11?.evidence.external_provider_required, dn11?.status === 'PROVIDER_REQUIRED',
    'the provider-required flag must agree with the actual DN-11 verdict');
  assert.notEqual(dn11?.evidence.completed_stages, 21,
    'the incomplete pipeline must not be represented as a completed 21-stage run');
  assert.equal(dn11?.evidence.proof_bundle_verified, false);
  const dn05 = report.results.find((node) => node.node_id === 'DN-05');
  assert.ok(dn05?.status === 'FAIL_CLOSED' || dn05?.status === 'PROVIDER_REQUIRED',
    'the audit must fail closed before the provider gate or explicitly report the unmet provider dependency when that gate is reached');
  assert.equal(dn05?.evidence.external_provider_required, dn05?.status === 'PROVIDER_REQUIRED',
    'the DN-05 provider-required flag must agree with its verdict');
  assert.equal(dn05?.evidence.proof_integrity_verified, false);
  assert.equal(dn05?.evidence.public_audit_token_present, false);
  const dn29 = report.results.find((node) => node.node_id === 'DN-29');
  assert.ok(dn29?.status === 'FAIL_CLOSED' || dn29?.status === 'PROVIDER_REQUIRED',
    'the vault must fail closed before the provider gate or explicitly report the unmet provider dependency when that gate is reached');
  assert.equal(dn29?.evidence.external_provider_required, dn29?.status === 'PROVIDER_REQUIRED',
    'the DN-29 provider-required flag must agree with its verdict');
  const dn07 = report.results.find((node) => node.node_id === 'DN-07');
  assert.equal(dn07?.status, 'PROVIDER_REQUIRED',
    'local tamper detection must not be represented as cross-restart durability');
  assert.equal(dn07?.evidence.durable_across_restart_verified, false);
  assert.equal(dn07?.evidence.persistence_provider_required, true);
});

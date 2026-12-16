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
  assert.equal(dn11?.status, 'FAIL_CLOSED',
    'the pipeline must refuse to run without a source-bound DH-S-001 implementation; no provider status may be inferred from missing source');
  assert.equal(dn11?.evidence.source_bound, false);
  assert.equal(dn11?.evidence.completed_stages, 0);
  assert.match(String(dn11?.evidence.reason ?? ''), /source is missing or does not match/);
  const dn05 = report.results.find((node) => node.node_id === 'DN-05');
  assert.equal(dn05?.status, 'FAIL_CLOSED',
    'the audit node must not claim provider-required status when no source-bound proof candidate exists');
  assert.equal(dn05?.evidence.proof_integrity_verified, false);
  assert.equal(dn05?.evidence.public_audit_token_present, false);
  assert.equal(dn05?.evidence.external_provider_required, false);
  const dn29 = report.results.find((node) => node.node_id === 'DN-29');
  assert.equal(dn29?.status, 'FAIL_CLOSED',
    'the solution vault must fail closed when its source-bound solution and proof bundle are absent');
  assert.equal(dn29?.evidence.status, 'MISSING');
  assert.equal(dn29?.evidence.proof_bundle_integrity_verified, false);
  const dn07 = report.results.find((node) => node.node_id === 'DN-07');
  assert.equal(dn07?.status, 'PROVIDER_REQUIRED',
    'local tamper detection must not be represented as cross-restart durability');
  assert.equal(dn07?.evidence.durable_across_restart_verified, false);
  assert.equal(dn07?.evidence.persistence_provider_required, true);
});

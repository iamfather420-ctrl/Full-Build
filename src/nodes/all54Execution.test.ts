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
  // The 54-node suite runs in two valid contexts: an isolated run may stop
  // before the external Stage 14 provider gate, while full enterprise CI can
  // reach that gate. The status must agree with evidence; neither is proof.
  const dn11 = report.results.find((node) => node.node_id === 'DN-11');
  assert.ok(dn11, 'DN-11 must be present in the 54-node report');
  assert.ok(['FAIL_CLOSED', 'PROVIDER_REQUIRED'].includes(dn11.status),
    'a source-bound but unverified pipeline must remain blocked or explicitly provider-required');
  assert.equal(dn11.evidence.source_bound, true,
    'the fixture contains a source whose hash is bound');
  const dn11ProviderRequired = dn11.status === 'PROVIDER_REQUIRED';
  assert.equal(dn11.evidence.first_party_oracle_required, dn11ProviderRequired,
    'provider-required status must agree with the missing first-party oracle evidence');
  assert.equal(dn11.evidence.external_provider_required, false,
    'the first-party-only policy must not invoke or require a third-party AI provider');
  assert.equal(dn11.claim_scope, dn11ProviderRequired ? 'SANDBOX' : 'LOCAL');
  assert.equal(dn11.evidence.proof_bundle_verified, false,
    'a source-bound partial bundle is not a verified proof bundle');
  assert.notEqual(dn11.evidence.completed_stages, 21);
  if (dn11ProviderRequired) {
    assert.equal(typeof dn11.evidence.provider_blocker, 'string');
    assert.ok(dn11.evidence.provider_blocker.length > 0);
  }

  const dn05 = report.results.find((node) => node.node_id === 'DN-05');
  assert.ok(dn05, 'DN-05 must be present in the 54-node report');
  assert.ok(['FAIL_CLOSED', 'PROVIDER_REQUIRED'].includes(dn05.status),
    'the audit node cannot claim success without a verified source-bound proof');
  const dn05ProviderRequired = dn05.status === 'PROVIDER_REQUIRED';
  assert.equal(dn05.evidence.first_party_oracle_required, dn05ProviderRequired);
  assert.equal(dn05.evidence.external_provider_required, false);
  assert.equal(dn05.claim_scope, dn05ProviderRequired ? 'SANDBOX' : 'LOCAL');
  assert.equal(dn05.evidence.proof_integrity_verified, false);
  assert.equal(dn05.evidence.public_audit_token_present, false);

  const dn29 = report.results.find((node) => node.node_id === 'DN-29');
  assert.ok(dn29, 'DN-29 must be present in the 54-node report');
  assert.ok(['FAIL_CLOSED', 'PROVIDER_REQUIRED'].includes(dn29.status),
    'the preserved vault cannot claim verification without an intact verified proof bundle');
  const dn29ProviderRequired = dn29.status === 'PROVIDER_REQUIRED';
  assert.equal(dn29.evidence.first_party_oracle_required, dn29ProviderRequired);
  assert.equal(dn29.evidence.external_provider_required, false);
  assert.equal(dn29.claim_scope, dn29ProviderRequired ? 'SANDBOX' : 'LOCAL');
  assert.equal(dn29.evidence.proof_bundle_integrity_verified, false);
  const dn30 = report.results.find((node) => node.node_id === 'DN-30');
  assert.equal(dn30?.status, 'PROVIDER_REQUIRED');
  assert.equal(dn30?.claim_scope, 'SANDBOX');
  assert.equal(dn30?.evidence.first_party_oracle_required, true);
  assert.equal(dn30?.evidence.external_provider_required, false);
  assert.equal(dn30?.evidence.independent_oracle_attestation_verified, false);
  assert.equal(dn30?.evidence.third_party_evaluator_invoked, false);
  assert.equal(dn30?.evidence.production_activation_authorized, false);

  const dn45 = report.results.find((node) => node.node_id === 'DN-45');
  assert.equal(dn45?.status, 'PROVIDER_REQUIRED');
  assert.equal(dn45?.claim_scope, 'SANDBOX');
  assert.equal(dn45?.executed, true, 'the contract-admission guard executes');
  assert.equal(dn45?.evidence.provider_required, true);
  assert.equal(dn45?.evidence.external_provider_required, true);
  assert.equal(dn45?.evidence.execution_kind, 'CONTRACT_ADMISSION_GUARD');
  assert.equal(dn45?.evidence.formal_model_executed, false);
  assert.equal(dn45?.evidence.canonical_120_mutated, false);
  assert.equal(dn45?.evidence.production_activation_authorized, false);

  const dn07 = report.results.find((node) => node.node_id === 'DN-07');
  assert.equal(dn07?.status, 'PROVIDER_REQUIRED',
    'local tamper detection must not be represented as cross-restart durability');
  assert.equal(dn07?.evidence.durable_across_restart_verified, false);
  assert.equal(dn07?.evidence.persistence_provider_required, true);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStage14TestFaultOutcome, isStage14TestFaultInjectionEnabled, shouldHaltAfterStageOutcome } from './Stage14FaultInjection';

test('Class A transient faults remain blocked and permit only a separate candidate resynthesis', () => {
  const outcome = buildStage14TestFaultOutcome({
    fault_class: 'CLASS_A_RECOVERABLE',
    fault_code: 'TRANSIENT_CONNECTOR_TIMEOUT',
  });
  assert.equal(outcome.status, 'BLOCKED');
  assert.equal(outcome.evidence.candidate_resynthesis_permitted, true);
  assert.equal(outcome.evidence.retry_executed, false);
  assert.equal(outcome.evidence.gate_policy_modified, false);
  assert.equal(outcome.evidence.evidence_preserved, true);
  assert.equal(outcome.evidence.force_halt, false);
});

test('Class B invariant faults hard-lock and never permit autonomous recovery', () => {
  const outcome = buildStage14TestFaultOutcome({
    fault_class: 'CLASS_B_INVARIANT',
    fault_code: 'DN36_POLICY_INTERLOCK',
  });
  assert.equal(outcome.status, 'FAILED');
  assert.equal(outcome.evidence.hard_lock, true);
  assert.equal(outcome.evidence.candidate_resynthesis_permitted, false);
  assert.equal(outcome.evidence.retry_executed, false);
  assert.equal(outcome.evidence.gate_policy_modified, false);
  assert.equal(outcome.evidence.force_halt, true);
});

test('Class U indeterminate faults freeze the branch for review', () => {
  const outcome = buildStage14TestFaultOutcome({
    fault_class: 'CLASS_U_INDETERMINATE',
    fault_code: 'MISSING_WITNESS',
  });
  assert.equal(outcome.status, 'BLOCKED');
  assert.equal(outcome.evidence.branch_frozen, true);
  assert.equal(outcome.evidence.review_required, true);
  assert.equal(outcome.evidence.candidate_resynthesis_permitted, false);
  assert.equal(outcome.evidence.retry_executed, false);
  assert.equal(outcome.evidence.force_halt, true);
});

test('fault injection rejects class/code mismatches and cannot manufacture PASS', () => {
  assert.throws(() => buildStage14TestFaultOutcome({
    fault_class: 'CLASS_A_RECOVERABLE',
    fault_code: 'DN36_POLICY_INTERLOCK',
  }), /STAGE14_FAULT_CLASS_CODE_MISMATCH/);
  for (const fault of [
    { fault_class: 'CLASS_A_RECOVERABLE' as const, fault_code: 'TRANSIENT_NETWORK_FAILURE' as const },
    { fault_class: 'CLASS_B_INVARIANT' as const, fault_code: 'CUSTODY_SIGNATURE_INVALID' as const },
    { fault_class: 'CLASS_U_INDETERMINATE' as const, fault_code: 'CONTRADICTORY_TELEMETRY' as const },
  ]) {
    assert.notEqual(buildStage14TestFaultOutcome(fault).status, 'PASSED');
  }
});

test('test seam requires both NODE_ENV=test and explicit opt-in', () => {
  assert.equal(isStage14TestFaultInjectionEnabled({ NODE_ENV: 'test', SOLVEX_ENABLE_STAGE14_TEST_FAULTS: 'true' }), true);
  assert.equal(isStage14TestFaultInjectionEnabled({ NODE_ENV: 'production', SOLVEX_ENABLE_STAGE14_TEST_FAULTS: 'true' }), false);
  assert.equal(isStage14TestFaultInjectionEnabled({ NODE_ENV: 'test', SOLVEX_ENABLE_STAGE14_TEST_FAULTS: 'false' }), false);
  assert.equal(isStage14TestFaultInjectionEnabled({ NODE_ENV: 'test' }), false);
});

test('Stage 14 hard-stop decision cannot be bypassed by generic continuation options', () => {
  const classA = buildStage14TestFaultOutcome({
    fault_class: 'CLASS_A_RECOVERABLE',
    fault_code: 'TRANSIENT_CONNECTOR_TIMEOUT',
  });
  const classB = buildStage14TestFaultOutcome({
    fault_class: 'CLASS_B_INVARIANT',
    fault_code: 'DN36_POLICY_INTERLOCK',
  });
  const classU = buildStage14TestFaultOutcome({
    fault_class: 'CLASS_U_INDETERMINATE',
    fault_code: 'MISSING_WITNESS',
  });
  assert.equal(shouldHaltAfterStageOutcome({ stage: 14, status: classA.status, evidence: classA.evidence }), true);
  assert.equal(shouldHaltAfterStageOutcome({
    stage: 14, status: classA.status, evidence: classA.evidence, continueAfterProviderRequired: true
  }), false);
  assert.equal(shouldHaltAfterStageOutcome({
    stage: 14, status: classB.status, evidence: classB.evidence,
    continueAfterFailure: true, continueAfterProviderRequired: true
  }), true);
  assert.equal(shouldHaltAfterStageOutcome({
    stage: 14, status: classU.status, evidence: classU.evidence,
    continueAfterFailure: true, continueAfterProviderRequired: true
  }), true);
  assert.equal(shouldHaltAfterStageOutcome({ stage: 14, status: 'PASSED' }), false);
});

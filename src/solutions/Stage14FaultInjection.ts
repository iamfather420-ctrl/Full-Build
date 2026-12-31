export type Stage14FaultClass =
  | 'CLASS_A_RECOVERABLE'
  | 'CLASS_B_INVARIANT'
  | 'CLASS_U_INDETERMINATE';

export type Stage14FaultCode =
  | 'TRANSIENT_CONNECTOR_TIMEOUT'
  | 'TRANSIENT_RESOURCE_EXHAUSTION'
  | 'TRANSIENT_NETWORK_FAILURE'
  | 'DN36_POLICY_INTERLOCK'
  | 'CANONICAL_INVARIANT_VIOLATION'
  | 'CUSTODY_SIGNATURE_INVALID'
  | 'CONTRADICTORY_TELEMETRY'
  | 'MISSING_WITNESS'
  | 'INSUFFICIENT_EVIDENCE';

export interface Stage14TestFault {
  fault_class: Stage14FaultClass;
  fault_code: Stage14FaultCode;
}

export interface Stage14TestFaultOutcome {
  status: 'BLOCKED' | 'FAILED';
  reason: string;
  evidence: Record<string, unknown> & {
    test_only_fault_injection: true;
    fault_class: Stage14FaultClass;
    fault_code: Stage14FaultCode;
    gate_policy_modified: false;
    retry_executed: false;
    evidence_preserved: true;
    candidate_resynthesis_permitted: boolean;
    hard_lock: boolean;
    branch_frozen: boolean;
    review_required: boolean;
    force_halt: boolean;
  };
}

const CODES_BY_CLASS: Record<Stage14FaultClass, ReadonlySet<Stage14FaultCode>> = {
  CLASS_A_RECOVERABLE: new Set([
    'TRANSIENT_CONNECTOR_TIMEOUT',
    'TRANSIENT_RESOURCE_EXHAUSTION',
    'TRANSIENT_NETWORK_FAILURE',
  ]),
  CLASS_B_INVARIANT: new Set([
    'DN36_POLICY_INTERLOCK',
    'CANONICAL_INVARIANT_VIOLATION',
    'CUSTODY_SIGNATURE_INVALID',
  ]),
  CLASS_U_INDETERMINATE: new Set([
    'CONTRADICTORY_TELEMETRY',
    'MISSING_WITNESS',
    'INSUFFICIENT_EVIDENCE',
  ]),
};

/**
 * Produces only a fail-closed Stage 14 fault outcome.
 * This helper cannot synthesize a PASS, authorize recovery, or mutate gate policy.
 */
export function buildStage14TestFaultOutcome(fault: Stage14TestFault): Stage14TestFaultOutcome {
  if (!CODES_BY_CLASS[fault.fault_class]?.has(fault.fault_code)) {
    throw new TypeError('STAGE14_FAULT_CLASS_CODE_MISMATCH');
  }
  const classA = fault.fault_class === 'CLASS_A_RECOVERABLE';
  const classB = fault.fault_class === 'CLASS_B_INVARIANT';
  const classU = fault.fault_class === 'CLASS_U_INDETERMINATE';
  return {
    status: classB ? 'FAILED' : 'BLOCKED',
    reason: `TEST_ONLY_STAGE14_FAULT:${fault.fault_class}:${fault.fault_code}`,
    evidence: {
      test_only_fault_injection: true,
      fault_class: fault.fault_class,
      fault_code: fault.fault_code,
      gate_policy_modified: false,
      retry_executed: false,
      evidence_preserved: true,
      candidate_resynthesis_permitted: classA,
      hard_lock: classB,
      branch_frozen: classU,
      review_required: classU,
      force_halt: classB || classU,
    },
  };
}

/** Both guards must be present; this option is never enabled by a production request. */
export function isStage14TestFaultInjectionEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === 'test' && env.SOLVEX_ENABLE_STAGE14_TEST_FAULTS === 'true';
}

export function shouldHaltAfterStageOutcome(input: {
  stage: number;
  status: 'PASSED' | 'BLOCKED' | 'FAILED';
  continueAfterFailure?: boolean;
  continueAfterProviderRequired?: boolean;
  evidence?: Record<string, unknown>;
}): boolean {
  const forceHalt = input.evidence?.force_halt === true;
  const deferredProviderBoundary = !forceHalt &&
    input.continueAfterProviderRequired === true &&
    input.stage === 14 &&
    input.status === 'BLOCKED';
  return forceHalt ||
    (input.status !== 'PASSED' && input.continueAfterFailure !== true && !deferredProviderBoundary);
}

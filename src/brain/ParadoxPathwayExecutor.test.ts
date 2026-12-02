import assert from 'node:assert/strict';
import test from 'node:test';
import { executeParadoxPathways } from './ParadoxPathwayExecutor.ts';
import { EXECUTABLE_PARADOXES } from './ParadoxPathway.ts';

test('executes all five mapped paradox solvers and fails closed at inactive brain composition gate', async () => {
  const result = await executeParadoxPathways();

  assert.equal(result.connection, 'FIVE_SOLVER_OUTPUTS_TO_COMPOSITE_REASONING_KERNEL');
  assert.equal(result.proofs.length, 5);
  assert.deepEqual(
    result.proofs.map((proof) => proof.paradox_code),
    EXECUTABLE_PARADOXES.map((mapping) => mapping.paradoxCode)
  );
  assert.ok(result.proofs.every((proof) => proof.authentic && proof.proved && proof.solver_result === 'unsat'));
  assert.ok(result.proofs.every((proof) => /^[a-f0-9]{64}$/.test(proof.certificate_sha256)));
  if (result.candidate) {
    assert.equal(result.blocked_reason, null);
    assert.equal(result.candidate.status, 'VERIFICATION_PENDING');
    assert.equal(result.candidate.requires_fresh_verification, true);
  } else {
    assert.match(result.blocked_reason ?? '', /DAISY_BRAIN_FAIL_CLOSED/);
  }
});

import assert from 'node:assert/strict';
import { EXECUTABLE_PARADOXES } from '../src/brain/ParadoxPathway';
import { DaisySubsystemExecutors } from '../src/nodes/DaisySubsystemExecutors';
import { AUTHORITATIVE_32_DH_CONTRACTS } from '../src/formal/dhAuthoritativeFormalContracts';
import { DHFormalVerifier } from '../src/proofs/DHFormalVerifier';
import {
  Z3FormalProofEngine,
  isAuthenticZ3ExecutionReceipt,
} from '../src/proofs/Z3FormalProofEngine';

const expectedIds = [
  'DH-P-001',
  'DH-P-002',
  'DH-P-003',
  'DH-P-004',
  'DH-P-005',
  'DH-P-006',
] as const;

const relaxations: Record<string, (s: string) => string> = {
  'DH-P-001': s => s.replace(
    '(assert (< (* vA t) (+ d0 (* vT t))))',
    '(assert true)',
  ),
  'DH-P-002': s => s.replace(
    '(assert (= in_R (not in_R)))',
    '(assert true)',
  ),
  'DH-P-003': s => s.replace(
    '(assert (forall ((x Person)) (= (shaves barber x) (not (shaves x x)))))',
    '(assert true)',
  ),
  'DH-P-004': s => s.replace(
    '(assert (= truth_value (not truth_value)))',
    '(assert true)',
  ),
  'DH-P-005': s => s.replace(
    '(assert (forall ((w Word)) (= (applies het w) (not (applies w w)))))',
    '(assert true)',
  ),
  'DH-P-006': s => s.replace(
    '(assert (= C (=> C arbitrary_falsehood)))',
    '(assert true)',
  ),
};

async function main() {
  assert.deepEqual(EXECUTABLE_PARADOXES.map(x => x.paradoxCode), expectedIds,
    'Executable pathway IDs must match the canonical DH-P-001..006 order.');

  const verifier = DHFormalVerifier.getInstance();
  const engine = Z3FormalProofEngine.getInstance();
  const contracts = new Map(AUTHORITATIVE_32_DH_CONTRACTS.map(item => [item.case_id, item]));
  const receipts: Array<Record<string, unknown>> = [];

  for (const caseId of expectedIds) {
    const contract = contracts.get(caseId);
    assert.ok(contract, `missing authoritative contract ${caseId}`);
    assert.equal(contract.expected_result, 'unsat', `${caseId} expected result declaration`);

    // Primary run: Z3FormalProofEngine, parsing the authoritative DH SMT-LIB contract.
    const primary = await engine.executeSmtVerification(
      contract.case_id,
      contract.name,
      contract.domain,
      contract.formal_proposition,
      contract.z3_smt_assertion,
      contract.expected_result,
      `Executed canonical authoritative contract ${caseId}.`,
    );
    assert.equal(primary.solver_result, 'unsat', `${caseId} primary Z3 result`);
    assert.equal(primary.proved, true, `${caseId} primary proof status`);
    assert.equal(isAuthenticZ3ExecutionReceipt(primary), true, `${caseId} primary receipt authenticity`);

    // Separate verifier implementation, fresh context; then a second fresh-context replay.
    const independent = await verifier.executeInFreshZ3Context(contract.z3_smt_assertion);
    assert.equal(independent.result, 'unsat', `${caseId} independent verifier result`);
    const replay = await verifier.executeInFreshZ3Context(contract.z3_smt_assertion);
    assert.equal(replay.result, 'unsat', `${caseId} cleanroom replay`);

    // Adversarial mutation: relax the contradiction and require a SAT countermodel.
    const mutate = relaxations[caseId];
    assert.ok(mutate, `${caseId} mutation is defined`);
    const mutated = mutate(contract.z3_smt_assertion);
    assert.notEqual(mutated, contract.z3_smt_assertion, `${caseId} mutation changed source`);
    const mutation = await engine.verifyCustomSmtScript(`mutation-${caseId}`, mutated, 'sat');
    assert.equal(mutation.solver_result, 'sat', `${caseId} relaxed contract must become SAT`);
    assert.equal(mutation.proved, true, `${caseId} mutation expected-result check`);
    assert.equal(isAuthenticZ3ExecutionReceipt(mutation), true, `${caseId} mutation receipt authenticity`);

    receipts.push({
      case_id: caseId,
      name: contract.name,
      formal_scope: contract.scope,
      primary: { result: primary.solver_result, authentic: isAuthenticZ3ExecutionReceipt(primary), certificate_sha256: primary.certificate_sha256 },
      independent_verifier: { result: independent.result, solver_version: independent.solver_version },
      fresh_replay: { result: replay.result, solver_version: replay.solver_version },
      relaxed_mutation: { result: mutation.solver_result, authentic: isAuthenticZ3ExecutionReceipt(mutation), certificate_sha256: mutation.certificate_sha256 },
    });
  }

  const reconciliation = verifier.getReconciliationTable();
  for (const caseId of ['DH-P-005', 'DH-P-006']) {
    const row = reconciliation.find(item => item.original_case_id === caseId);
    assert.ok(row, `missing canonical identity row ${caseId}`);
    const contract = contracts.get(caseId);
    assert.equal(row.original_name, contract?.name, `${caseId} canonical name mismatch`);
  }

  // Run the actual existing cognitive-node route. DN-23 owns both semantic contracts;
  // the 54-node architecture remains unchanged.
  const executors = new DaisySubsystemExecutors();
  const nodeResults = [];
  for (const nodeId of ['DN-21', 'DN-22', 'DN-23', 'DN-24', 'DN-26']) {
    const result = await executors.executeNode(nodeId);
    assert.equal(result.status, 'SUCCESS', `${nodeId} execution`);
    nodeResults.push({
      node_id: result.node_id,
      name: result.name,
      status: result.status,
      evidence: result.evidence,
    });
  }
  const sixthNode = nodeResults.find(item => item.node_id === 'DN-23');
  assert.ok(sixthNode);
  assert.equal(sixthNode.evidence.grelling_result, 'unsat');
  assert.equal(sixthNode.evidence.curry_result, 'unsat');
  assert.equal(sixthNode.evidence.independent_verification, true);

  const report = {
    schema: 'SOLVEX_CANONICAL_SIX_PATHWAY_INDEPENDENT_PROOF_V1',
    stage_six_status: 'PASS',
    scope: 'MODEL_LEVEL_FORMAL_VERIFICATION_ONLY',
    solver: 'Microsoft Research Z3 WASM',
    canonical_pathways: expectedIds,
    pathway_count: receipts.length,
    primary_z3_runs: receipts.length,
    separate_verifier_runs: receipts.length,
    fresh_context_replays: receipts.length,
    adversarial_sat_mutations: receipts.length,
    identity_reconciliation: 'PASS',
    cognitive_node_execution: nodeResults,
    receipts,
    activation_or_release_authorized: false,
    limitation: 'This proves the six encoded formal contracts under their stated assumptions and scopes. It is not an external human attestation, a 120-contract/46-gate activation certificate, or authorization to deploy.',
  };

  console.log(JSON.stringify(report, null, 2));
  console.log('PASS: STAGE SIX — all six canonical DH pathways independently re-executed, replayed, and mutation-tested.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

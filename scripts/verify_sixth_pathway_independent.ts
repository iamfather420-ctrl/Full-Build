import assert from 'node:assert/strict';
import { EXECUTABLE_PARADOXES } from '../src/brain/ParadoxPathway';
import {
  THEOREM_CATALOG,
  Z3FormalProofEngine,
  isAuthenticZ3ExecutionReceipt,
} from '../src/proofs/Z3FormalProofEngine';

const expected = [
  'THM-ZENO-ARCHIMEDEAN-06',
  'THM-RUSSELL-01',
  'THM-BARBER-02',
  'THM-LIAR-03',
  'THM-CURRY-04',
] as const;

const mutations: Record<string, (s: string) => string> = {
  'THM-ZENO-ARCHIMEDEAN-06': s => s.replace(
    '(assert (not (and (< d_next d) (> d_next 0.0))))',
    '(assert true)',
  ),
  'THM-RUSSELL-01': s => s.replace(
    '(assert (= (Member R R) (not (Member R R))))',
    '(assert true)',
  ),
  'THM-BARBER-02': s => s.replace(
    '(assert (forall ((p Person)) (= (Shaves Barber p) (not (Shaves p p)))))',
    '(assert true)',
  ),
  'THM-LIAR-03': s => s.replace(
    '(assert (= LiarStatement (not LiarStatement)))',
    '(assert true)',
  ),
  'THM-CURRY-04': s => s.replace(
    '(assert (= C (=> C FalseConst)))',
    '(assert true)',
  ),
};

async function main() {
  assert.deepEqual(EXECUTABLE_PARADOXES.map(x => x.theorem), expected);
  assert.equal(new Set(EXECUTABLE_PARADOXES.map(x => x.paradoxCode)).size, 5);

  const engine = Z3FormalProofEngine.getInstance();
  const catalog = new Map(THEOREM_CATALOG.map(item => [item.id, item]));
  const receipts: Array<Record<string, unknown>> = [];

  for (const theoremId of expected) {
    const theorem = catalog.get(theoremId);
    assert.ok(theorem, `missing theorem catalog entry: ${theoremId}`);

    const primary = await engine.proveCatalogTheorem(theoremId);
    assert.equal(isAuthenticZ3ExecutionReceipt(primary), true, `${theoremId}: primary receipt authenticity`);
    assert.equal(primary.solver_result, 'unsat', `${theoremId}: primary Z3 result`);
    assert.equal(primary.proved, true, `${theoremId}: primary expected-result match`);

    // A separate fresh Z3 context re-parses the exact same SMT-LIB input.
    const replay = await engine.verifyCustomSmtScript(
      `independent-replay-${theoremId}`,
      theorem.smt_script,
      'unsat',
    );
    assert.equal(isAuthenticZ3ExecutionReceipt(replay), true, `${theoremId}: replay receipt authenticity`);
    assert.equal(replay.solver_result, 'unsat', `${theoremId}: clean-context replay`);

    const mutated = mutations[theoremId](theorem.smt_script);
    assert.notEqual(mutated, theorem.smt_script, `${theoremId}: mutation must alter the assertion`);
    const mutationCheck = await engine.verifyCustomSmtScript(
      `mutation-${theoremId}`,
      mutated,
      'sat',
    );
    assert.equal(isAuthenticZ3ExecutionReceipt(mutationCheck), true, `${theoremId}: mutation receipt authenticity`);
    assert.equal(mutationCheck.solver_result, 'sat', `${theoremId}: relaxed-premise mutation must expose SAT`);

    receipts.push({
      theorem_id: theoremId,
      paradox_code: EXECUTABLE_PARADOXES.find(x => x.theorem === theoremId)?.paradoxCode,
      primary: { result: primary.solver_result, authentic: isAuthenticZ3ExecutionReceipt(primary), certificate_sha256: primary.certificate_sha256 },
      independent_replay: { result: replay.solver_result, authentic: isAuthenticZ3ExecutionReceipt(replay), certificate_sha256: replay.certificate_sha256 },
      mutation: { result: mutationCheck.solver_result, authentic: isAuthenticZ3ExecutionReceipt(mutationCheck), certificate_sha256: mutationCheck.certificate_sha256 },
    });
  }

  const report = {
    schema: 'SOLVEX_SIXTH_PATHWAY_INDEPENDENT_RECHECK_V1',
    status: 'FIVE_EXISTING_PATHWAYS_REVERIFIED',
    solver: 'Microsoft Research Z3 WASM',
    theorem_count: receipts.length,
    primary_runs: receipts.length,
    clean_context_replays: receipts.length,
    mutation_checks: receipts.length,
    receipts,
    sixth_pathway: {
      status: 'NOT_DERIVED',
      reason: 'Five UNSAT outcomes establish only that each encoded premise set is inconsistent. The five Boolean solver outcomes do not uniquely entail a sixth theorem or pathway. The composite kernel accepts a caller-supplied candidate and requires fresh activation evidence; it is not itself a candidate-discovery algorithm.',
      release_or_activation_authorized: false,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  console.log('PASS: five real Z3 executions, five fresh-context replays, and five SAT mutation checks.');
  console.log('BLOCKED: no sixth pathway has been derived; no candidate was fabricated.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { DHFormalVerifier } from '../src/proofs/DHFormalVerifier';
import { REAL_32_DH_FORMAL_REGISTRY } from '../src/data/dhParadoxFormalRegistry';
import { dhAlternateCatalogSummary } from '../src/formal/DhCanonicalIdentity';

async function main() {
  DHFormalVerifier.setPlatform({ execSync: cp.execSync, fs });
  const verifier = DHFormalVerifier.getInstance();
  const records = REAL_32_DH_FORMAL_REGISTRY;
  const summary = dhAlternateCatalogSummary();
  const results: Array<Record<string, unknown>> = [];

  for (const contract of records) {
    const primary = await verifier.executeInFreshZ3Context(contract.z3_smt_assertion);
    const replay = await verifier.executeInFreshZ3Context(contract.z3_smt_assertion);
    results.push({
      catalog_record_id: contract.catalog_record_id,
      canonical_case_id: contract.canonical_case_id,
      source_case_id: contract.source_case_id,
      name: contract.name,
      classification: contract.classification,
      admission_status: contract.admission_status,
      formal_validation_status: contract.formal_validation_status,
      expected_result: contract.expected_result,
      actual_result: primary.result,
      replay_result: replay.result,
      expected_match: primary.result === contract.expected_result,
      replay_match: primary.result === replay.result,
      solver_version: primary.solver_version,
      primary_duration_ms: primary.duration_ms,
      replay_duration_ms: replay.duration_ms,
      sat_countermodel: primary.result === 'sat' ? primary.model ?? null : null,
      sat_witness_captured: primary.result === 'sat' && typeof primary.model === 'string' && primary.model.length > 0,
      solver_error: primary.error ?? replay.error ?? null,
      semantic_fidelity: 'NOT_ESTABLISHED_BY_SOLVER_RESULT',
    });
  }

  const condorcetWitness = results.find((r) => r.canonical_case_id === 'DH-X-006');
  const condorcetWitnessVerified = condorcetWitness?.actual_result === 'sat'
    && condorcetWitness?.sat_witness_captured === true;
  const expectedMatches = results.filter((r) => r.expected_match === true).length;
  const replayMatches = results.filter((r) => r.replay_match === true).length;
  const errors = results.filter((r) => r.actual_result === 'error' || r.actual_result === 'unknown').length;
  const report = {
    schema: 'DAISY_ALTERNATE_DH_CATALOG_EXECUTION_AUDIT_V1',
    timestamp: new Date().toISOString(),
    commit_sha: verifier.getCommitSha(),
    solver: 'Microsoft Research Z3 WASM',
    scope: 'Fresh-context solver execution and replay only. This report does not certify semantic fidelity or admit candidates.',
    catalog_summary: summary,
    total_cases: records.length,
    attempted: results.length,
    expected_result_matches: expectedMatches,
    replay_matches: replayMatches,
    unknown_or_error_count: errors,
    solver_execution_status: results.length === 32 && expectedMatches === 32 && replayMatches === 32 && errors === 0
      ? 'ALL_EXPECTED_SOLVER_RESULTS_MATCHED'
      : results.length > 0 ? 'PARTIAL_OR_FAILED' : 'FAILED',
    condorcet_witness_status: condorcetWitnessVerified ? 'SAT_WITNESS_CAPTURED' : 'MISSING',
    semantic_fidelity_status: 'NOT_ESTABLISHED',
    candidates_admitted: 0,
    results,
  };

  const artifactsDir = path.resolve(process.cwd(), 'artifacts');
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, 'dh-alternate-catalog-execution-audit.json'),
    JSON.stringify(report, null, 2),
    'utf8',
  );
  console.log(JSON.stringify(report, null, 2));
  if (report.solver_execution_status !== 'ALL_EXPECTED_SOLVER_RESULTS_MATCHED' || !condorcetWitnessVerified) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[DH alternate catalog audit] fatal:', error);
  process.exitCode = 1;
});

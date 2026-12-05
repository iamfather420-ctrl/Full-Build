import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData';
import { AUTHORITATIVE_32_DH_CONTRACTS } from '../formal/dhAuthoritativeFormalContracts';
import type { ReasoningComponent } from './DaisyReasoningKernel';

export type DaisyParadoxGroup = 'DFRL' | 'DH';

export interface DaisyParadoxRecord {
  id: string;
  group: DaisyParadoxGroup;
  name: string;
  domain: string;
  statement: string;
  formalization: string;
  expected_solver_result: 'sat' | 'unsat';
  source_ref: string;
  declared_scope: string;
  classification: string;
  proof_ref?: string;
  contract_hash?: string;
}

/**
 * Joins the existing 88 DFRL registry and 32 DH formal contracts without
 * conflating corpus entries with brain nodes or tether edges. This is a
 * source-preserving registry adapter, not a claim that every record has a
 * fresh implementation-level proof.
 */
export function getDaisyParadoxCorpus(): DaisyParadoxRecord[] {
  if (REAL_88_PARADOX_REGISTRY.length !== 88) {
    throw new Error(`DAISY_PARADOX_CORPUS_BLOCKED: expected 88 DFRL records, found ${REAL_88_PARADOX_REGISTRY.length}`);
  }
  if (AUTHORITATIVE_32_DH_CONTRACTS.length !== 32) {
    throw new Error(`DAISY_PARADOX_CORPUS_BLOCKED: expected 32 DH records, found ${AUTHORITATIVE_32_DH_CONTRACTS.length}`);
  }

  const dfrl: DaisyParadoxRecord[] = REAL_88_PARADOX_REGISTRY.map((item) => ({
    id: item.code,
    group: 'DFRL',
    name: item.name,
    domain: item.domain,
    statement: item.classical_antinomy,
    formalization: item.z3_smt_assertion,
    expected_solver_result: item.expected_solver_result,
    source_ref: 'src/data/paradoxData.ts',
    declared_scope: item.model_scope,
    classification: item.model_classification,
    proof_ref: item.proof_bundle_ref,
  }));

  const dh: DaisyParadoxRecord[] = AUTHORITATIVE_32_DH_CONTRACTS.map((item) => ({
    id: item.case_id,
    group: 'DH',
    name: item.name,
    domain: item.domain,
    statement: item.statement,
    formalization: item.z3_smt_assertion,
    expected_solver_result: item.expected_result,
    source_ref: item.source_file,
    declared_scope: item.scope,
    classification: 'AUTHORITATIVE_FORMAL_CONTRACT',
    contract_hash: item.contract_hash,
  }));

  const corpus = [...dfrl, ...dh];
  const ids = corpus.map((item) => item.id);
  if (corpus.length !== 120 || new Set(ids).size !== 120) {
    throw new Error('DAISY_PARADOX_CORPUS_BLOCKED: combined corpus must contain 120 unique source records.');
  }
  return corpus;
}

/**
 * Adapts corpus records into DaisyReasoningKernel inputs. They deliberately
 * enter as unverified components: registry presence is not fresh proof.
 */
export function getDaisyParadoxReasoningComponents(): ReasoningComponent[] {
  return getDaisyParadoxCorpus().map((record) => ({
    id: record.id,
    kind: 'PARADOX',
    verified: false,
    provenance: record.source_ref,
  }));
}

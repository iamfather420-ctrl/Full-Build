import { AUTHORITATIVE_32_DH_CONTRACTS } from '../formal/dhAuthoritativeFormalContracts';
import { Z3FormalProofEngine } from '../proofs/Z3FormalProofEngine';
import { DH_BOOTSTRAP_PARADOXES } from './DHBootstrapParadoxRegistry';
import { ALTERNATE_DH_PROVENANCE, type AlternateDhProvenance } from './dhAlternateProvenance';

/**
 * One identity authority for DH.
 * DH-P-001..032 are the bootstrap records and are never renumbered.
 * Alternate historical ids are provenance aliases, not a second catalog.
 * Admitted additions use DH-X ids only.
 */
export const DH_CATALOG_SCHEMA = 'daisy-dh-catalog/v1';

export type CanonicalFormalClass =
  | 'FAITHFUL_SKELETON'
  | 'BOUNDED_NUMERIC_INSTANCE'
  | 'BOUNDED_INDUCTION'
  | 'PLANTED_CONTRADICTION'
  | 'HARDCODED_CONSTANT'
  | 'SAT_WITNESS_NOT_A_DERIVATION';

export interface CanonicalFormalAudit {
  case_id: string;
  name: string;
  formal_class: CanonicalFormalClass;
  expected_result: 'sat' | 'unsat';
  proves_real_world_claim: false;
  note: string;
}

const CANONICAL_FORMAL_CLASS: Record<string, { formal_class: CanonicalFormalClass; note: string }> = {
  'DH-P-001': { formal_class: 'BOUNDED_NUMERIC_INSTANCE', note: 'Hardcodes speeds 10 and 1 and head start 9, then asserts both meeting and still-behind.' },
  'DH-P-002': { formal_class: 'FAITHFUL_SKELETON', note: 'Boolean self-membership skeleton. Not a model of ZFC.' },
  'DH-P-003': { formal_class: 'FAITHFUL_SKELETON', note: 'Quantified barber condition. A skeleton, not a town census.' },
  'DH-P-004': { formal_class: 'FAITHFUL_SKELETON', note: 'Boolean liar skeleton.' },
  'DH-P-005': { formal_class: 'FAITHFUL_SKELETON', note: 'Heterological self-application skeleton.' },
  'DH-P-006': { formal_class: 'FAITHFUL_SKELETON', note: 'Curry implication skeleton. This id is Curry, not Burali-Forti.' },
  'DH-P-007': { formal_class: 'PLANTED_CONTRADICTION', note: 'Asserts a description length is both at least and below the same bound.' },
  'DH-P-008': { formal_class: 'PLANTED_CONTRADICTION', note: 'Asserts the diagonal number is both in the enumeration and different from it.' },
  'DH-P-009': { formal_class: 'PLANTED_CONTRADICTION', note: 'Asserts an ordinal is less than itself. It does not derive that from the class of all ordinals.' },
  'DH-P-010': { formal_class: 'PLANTED_CONTRADICTION', note: 'Asserts both a larger and a smaller power-set cardinality.' },
  'DH-P-011': { formal_class: 'BOUNDED_INDUCTION', note: 'Finite heap induction from 5 grains down to 1, not every vague predicate.' },
  'DH-P-012': { formal_class: 'FAITHFUL_SKELETON', note: 'Equality transitivity failure. Not a parts-replacement history.' },
  'DH-P-013': { formal_class: 'FAITHFUL_SKELETON', note: 'Travel implies the traveler is both born and unborn.' },
  'DH-P-014': { formal_class: 'FAITHFUL_SKELETON', note: 'An irreflexive cause relation cannot contain a self-cause.' },
  'DH-P-015': { formal_class: 'FAITHFUL_SKELETON', note: 'A universal and its contrapositive are the same statement in classical logic.' },
  'DH-P-016': { formal_class: 'PLANTED_CONTRADICTION', note: 'Asserts green and blue together after forbidding both. The grue predicate is not defined.' },
  'DH-P-017': { formal_class: 'PLANTED_CONTRADICTION', note: 'Asserts both decision principles at once. It does not model the predictor.' },
  'DH-P-018': { formal_class: 'HARDCODED_CONSTANT', note: 'Hardcodes payoffs 1 and 3 and then denies 1 < 3. The game is not derived.' },
  'DH-P-019': { formal_class: 'SAT_WITNESS_NOT_A_DERIVATION', note: 'Subgroup and total comparisons are independent reals, so a SAT model does not derive Simpson reversal.' },
  'DH-P-020': { formal_class: 'HARDCODED_CONSTANT', note: 'Sets stay at 1/3 and switch at 2/3, then refutes their equality. The doors are not enumerated.' },
  'DH-P-021': { formal_class: 'HARDCODED_CONSTANT', note: 'Assumes a 0.493 complement bound instead of computing the 365-day product.' },
  'DH-P-022': { formal_class: 'PLANTED_CONTRADICTION', note: 'Asserts the piece sum equals both one volume and two volumes.' },
  'DH-P-023': { formal_class: 'PLANTED_CONTRADICTION', note: 'Hardcodes a volume and asserts one surface bound both above and below the same value.' },
  'DH-P-024': { formal_class: 'FAITHFUL_SKELETON', note: 'A static infinite universe is assumed to imply infinite flux and finite flux.' },
  'DH-P-025': { formal_class: 'FAITHFUL_SKELETON', note: 'Assumes every positive N is observed, then sets the observation to zero. Not a resolution of Fermi.' },
  'DH-P-026': { formal_class: 'HARDCODED_CONSTANT', note: 'Hardcodes velocity 0.8 and factor 0.6, then denies the proper time differs.' },
  'DH-P-027': { formal_class: 'HARDCODED_CONSTANT', note: 'Hardcodes 2.8284 against the Bell bound 2. Neither number is derived.' },
  'DH-P-028': { formal_class: 'PLANTED_CONTRADICTION', note: 'Sets an interference term to 0 and also above 0.1.' },
  'DH-P-029': { formal_class: 'FAITHFUL_SKELETON', note: 'The instant velocity is set equal to a positive speed and to zero.' },
  'DH-P-030': { formal_class: 'PLANTED_CONTRADICTION', note: 'Sets the total time equal to t0 and greater than 2 t0. The series is not summed.' },
  'DH-P-031': { formal_class: 'SAT_WITNESS_NOT_A_DERIVATION', note: 'Hardcodes latencies 1.5 and 2.0. SAT only repeats those constants.' },
  'DH-P-032': { formal_class: 'BOUNDED_NUMERIC_INSTANCE', note: 'Checks only n=3, m=1 against 3m+1. Not the general Byzantine bound.' },
};

export function canonicalDhRecords() {
  if (DH_BOOTSTRAP_PARADOXES.length !== 32) throw new Error('Canonical DH bootstrap must stay 32 records.');
  return DH_BOOTSTRAP_PARADOXES.map((item) => ({ ...item }));
}

export function canonicalFormalAudit(): CanonicalFormalAudit[] {
  const contracts = new Map(AUTHORITATIVE_32_DH_CONTRACTS.map((item) => [item.case_id, item]));
  return canonicalDhRecords().map((item) => {
    const contract = contracts.get(item.code);
    const cls = CANONICAL_FORMAL_CLASS[item.code];
    if (!contract || !cls) throw new Error(`Canonical audit is missing ${item.code}.`);
    if (contract.name !== item.name) throw new Error(`${item.code} contract name ${contract.name} does not match bootstrap ${item.name}.`);
    return {
      case_id: item.code,
      name: item.name,
      formal_class: cls.formal_class,
      expected_result: contract.expected_result,
      proves_real_world_claim: false,
      note: cls.note,
    };
  });
}

export function admittedDhExtensions(): AlternateDhProvenance[] {
  return ALTERNATE_DH_PROVENANCE.filter((item) => item.kind === 'DISTINCT_ADMITTED');
}

export function dhCatalogCensus() {
  const alternate = ALTERNATE_DH_PROVENANCE;
  const admitted = admittedDhExtensions();
  const extensionIds = admitted.map((item) => item.extension_id);
  if (new Set(extensionIds).size !== admitted.length) throw new Error('Admitted DH-X ids collide.');
  for (const id of extensionIds) {
    if (!id || !/^DH-X-\d{3}$/.test(id)) throw new Error(`Extension id ${id} is not in the DH-X range.`);
    if (DH_BOOTSTRAP_PARADOXES.some((item) => item.code === id)) throw new Error(`${id} collides with a canonical id.`);
  }
  return {
    schema: DH_CATALOG_SCHEMA,
    activation_authorized: false as const,
    brain_activation_gate: 'INACTIVE' as const,
    canonical_dh: 32,
    admitted_extensions: admitted.length,
    alias_references: alternate.filter((item) => item.kind === 'ALIAS').length,
    distinct_not_admitted: alternate.filter((item) => item.kind === 'DISTINCT_NOT_ADMITTED').length,
    theorems_and_conjectures: alternate.filter((item) => item.kind === 'THEOREM_OR_CONJECTURE').length,
    counted_paradox_identities: 32 + admitted.length,
    live_solving_corpus: 120,
    live_solving_composition: '88 DFRL + 32 canonical DH',
    extensions_inside_live_solving_corpus: false,
    unsat_core_available: false,
    note: 'Aliases are not extra paradoxes. Theorems and conjectures are not DH paradoxes. DH-X records are cataloged separately and are not executed by the 88+32 runner.',
  };
}

export function lookupCanonicalDh(caseId: string) {
  const record = DH_BOOTSTRAP_PARADOXES.find((item) => item.code === caseId);
  return record ? { ...record, registry: 'canonical' as const } : undefined;
}

export function lookupDhExtension(extensionId: string) {
  return admittedDhExtensions().find((item) => item.extension_id === extensionId);
}

export function alternateProvenance(historicalId: string) {
  return ALTERNATE_DH_PROVENANCE.find((item) => item.historical_id === historicalId);
}

export interface SolverReceipt {
  registry: 'canonical' | 'alternate' | 'extension';
  id: string;
  name: string;
  expected_result: 'sat' | 'unsat';
  solver_result: string;
  matches_expected: boolean;
  certificate_sha256: string;
  witness: string | null;
  unsat_core: null;
  proves_real_world_claim: false;
}

export async function runDhSolverAudit(): Promise<SolverReceipt[]> {
  const engine = Z3FormalProofEngine.getInstance();
  const receipts: SolverReceipt[] = [];
  for (const contract of AUTHORITATIVE_32_DH_CONTRACTS) {
    const result = await engine.executeSmtVerification(
      contract.case_id,
      contract.name,
      contract.domain,
      contract.formal_proposition,
      contract.z3_smt_assertion,
      contract.expected_result,
      'Canonical DH contract was executed. A matching solver status is not a real-world proof.',
    );
    receipts.push({
      registry: 'canonical',
      id: contract.case_id,
      name: contract.name,
      expected_result: contract.expected_result,
      solver_result: result.solver_result,
      matches_expected: result.solver_result === contract.expected_result,
      certificate_sha256: result.certificate_sha256,
      witness: result.counterexample_model ? JSON.stringify(result.counterexample_model) : null,
      unsat_core: null,
      proves_real_world_claim: false,
    });
  }
  for (const row of ALTERNATE_DH_PROVENANCE) {
    const script = row.smt.includes('check-sat') ? row.smt : `${row.smt}\n(check-sat)`;
    const result = await engine.executeSmtVerification(
      `alternate-${row.historical_id}`,
      row.name,
      'ALTERNATE_PROVENANCE',
      row.proves,
      script,
      row.expected_result,
      'Alternate historical script was executed as provenance, not as a canonical identity.',
    );
    receipts.push({
      registry: row.kind === 'DISTINCT_ADMITTED' ? 'extension' : 'alternate',
      id: row.extension_id ?? row.historical_id,
      name: row.name,
      expected_result: row.expected_result,
      solver_result: result.solver_result,
      matches_expected: result.solver_result === row.expected_result,
      certificate_sha256: result.certificate_sha256,
      witness: result.counterexample_model ? JSON.stringify(result.counterexample_model) : null,
      unsat_core: null,
      proves_real_world_claim: false,
    });
  }
  return receipts;
}

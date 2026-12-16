import { DH_BOOTSTRAP_PARADOXES } from '../paradoxes/DHBootstrapParadoxRegistry';
import { AUTHORITATIVE_32_DH_CONTRACTS } from './dhAuthoritativeFormalContracts';
import { REAL_32_DH_FORMAL_REGISTRY, DHFormalContract } from '../data/dhParadoxFormalRegistry';

/**
 * Canonical DH identity is anchored to the bootstrap registry and its matching
 * authoritative contracts. The second historical 32-row registry is retained
 * as a separate source catalog and is never joined by its reused DH-P number.
 */
export interface DhIdentityRecord {
  case_id: string;
  public_name: string;
  authoritative_name: string;
  same_identity: boolean;
  public_source: 'src/paradoxes/DHBootstrapParadoxRegistry.ts';
  authoritative_source: 'src/formal/dhAuthoritativeFormalContracts.ts';
}

export type DhAlternateClassification =
  | 'CANONICAL_ALIAS'
  | 'ADDITIONAL_CANDIDATE'
  | 'THEOREM_OR_CONJECTURE';

export interface DhAlternateCatalogSummary {
  total_records: number;
  canonical_aliases: number;
  additional_candidates: number;
  theorem_or_conjecture_records: number;
  unique_catalog_record_ids: number;
  unique_source_case_ids: number;
}

const FAMILY_RULES: Array<{ key: string; pattern: RegExp }> = [
  { key: 'achilles', pattern: /achilles/ },
  { key: 'russell', pattern: /russell/ },
  { key: 'barber', pattern: /barber/ },
  { key: 'liar', pattern: /liar|epimenides/ },
  { key: 'grelling', pattern: /grelling|heterological/ },
  { key: 'curry', pattern: /curry/ },
  { key: 'berry', pattern: /berry/ },
  { key: 'richard', pattern: /richard/ },
  { key: 'burali', pattern: /burali/ },
  { key: 'cantor', pattern: /cantor/ },
  { key: 'sorites', pattern: /sorites|heap/ },
  { key: 'theseus', pattern: /theseus/ },
  { key: 'grandfather', pattern: /grandfather/ },
  { key: 'bootstrap', pattern: /bootstrap/ },
  { key: 'raven', pattern: /raven|hempel/ },
  { key: 'grue', pattern: /grue|goodman/ },
  { key: 'newcomb', pattern: /newcomb/ },
  { key: 'prisoner', pattern: /prisoner/ },
  { key: 'simpson', pattern: /simpson/ },
  { key: 'monty-hall', pattern: /monty/ },
  { key: 'birthday', pattern: /birthday/ },
  { key: 'banach-tarski', pattern: /banach/ },
  { key: 'gabriel-horn', pattern: /gabriel|torricelli/ },
  { key: 'olbers', pattern: /olbers/ },
  { key: 'fermi', pattern: /fermi/ },
  { key: 'twin', pattern: /twin/ },
  { key: 'epr', pattern: /epr/ },
  { key: 'schrodinger', pattern: /schrodinger/ },
  { key: 'zeno-arrow', pattern: /arrow/ },
  { key: 'zeno-dichotomy', pattern: /dichotomy/ },
  { key: 'braess', pattern: /braess/ },
  { key: 'byzantine', pattern: /byzantine/ },
];

export function normalizeParadoxName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function paradoxFamilyKey(name: string): string | null {
  const normalized = normalizeParadoxName(name);
  for (const rule of FAMILY_RULES) {
    if (rule.pattern.test(normalized)) return rule.key;
  }
  return null;
}

/** One row per original DH-P identity, not one row per historical source row. */
export function dhIdentityRecords(): DhIdentityRecord[] {
  if (DH_BOOTSTRAP_PARADOXES.length !== 32) {
    throw new Error(`Canonical DH bootstrap must contain 32 records, found ${DH_BOOTSTRAP_PARADOXES.length}.`);
  }
  const authoritative = new Map(AUTHORITATIVE_32_DH_CONTRACTS.map((item) => [item.case_id, item]));
  if (authoritative.size !== 32) {
    throw new Error(`Authoritative DH contracts must contain 32 unique IDs, found ${authoritative.size}.`);
  }
  const canonicalIds = DH_BOOTSTRAP_PARADOXES.map((item) => item.code);
  if (new Set(canonicalIds).size !== 32) throw new Error('Canonical DH bootstrap contains duplicate IDs.');

  return DH_BOOTSTRAP_PARADOXES.map((item) => {
    const contract = authoritative.get(item.code);
    if (!contract) throw new Error(`Authoritative DH contracts have no ${item.code}.`);
    const bootstrapKey = paradoxFamilyKey(item.name);
    const contractKey = paradoxFamilyKey(contract.name);
    const sameIdentity = bootstrapKey !== null && bootstrapKey === contractKey;
    return {
      case_id: item.code,
      public_name: item.name,
      authoritative_name: contract.name,
      same_identity: sameIdentity,
      public_source: 'src/paradoxes/DHBootstrapParadoxRegistry.ts',
      authoritative_source: 'src/formal/dhAuthoritativeFormalContracts.ts',
    };
  });
}

export function dhIdentityConflicts(): DhIdentityRecord[] {
  return dhIdentityRecords().filter((item) => !item.same_identity);
}

export function dhIdentityById(caseId: string): DhIdentityRecord | undefined {
  return dhIdentityRecords().find((item) => item.case_id === caseId);
}

export function idsForFamily(family: 'curry' | 'grelling' | 'burali'): {
  public_ids: string[];
  authoritative_ids: string[];
} {
  const records = dhIdentityRecords();
  return {
    public_ids: records.filter((item) => paradoxFamilyKey(item.public_name) === family).map((item) => item.case_id),
    authoritative_ids: records.filter((item) => paradoxFamilyKey(item.authoritative_name) === family).map((item) => item.case_id),
  };
}

/** Historical second catalog. Its source DH-P IDs are provenance only. */
export function dhAlternateCatalogRecords(): DHFormalContract[] {
  return [...REAL_32_DH_FORMAL_REGISTRY];
}

export function dhAlternateRecordByCanonicalId(canonicalCaseId: string): DHFormalContract | undefined {
  return REAL_32_DH_FORMAL_REGISTRY.find((item) => item.canonical_case_id === canonicalCaseId);
}

export function dhAlternateRecordBySourceId(sourceCaseId: string): DHFormalContract | undefined {
  return REAL_32_DH_FORMAL_REGISTRY.find((item) => item.source_case_id === sourceCaseId);
}

export function dhAlternateCatalogSummary(): DhAlternateCatalogSummary {
  const records = dhAlternateCatalogRecords();
  return {
    total_records: records.length,
    canonical_aliases: records.filter((item) => item.classification === 'CANONICAL_ALIAS').length,
    additional_candidates: records.filter((item) => item.classification === 'ADDITIONAL_CANDIDATE').length,
    theorem_or_conjecture_records: records.filter((item) => item.classification === 'THEOREM_OR_CONJECTURE').length,
    unique_catalog_record_ids: new Set(records.map((item) => item.catalog_record_id)).size,
    unique_source_case_ids: new Set(records.map((item) => item.source_case_id)).size,
  };
}

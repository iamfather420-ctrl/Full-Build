import { AUTHORITATIVE_32_DH_CONTRACTS } from './dhAuthoritativeFormalContracts';
import { REAL_32_DH_FORMAL_REGISTRY } from '../data/dhParadoxFormalRegistry';

/**
 * The public DH registry and the bootstrap-grounded contract file reuse
 * DH-P-00N identifiers for different paradoxes. This module records both
 * names. It does not rewrite either registry and it does not add records.
 * A case id is not one paradox unless same_identity is true.
 */
export interface DhIdentityRecord {
  case_id: string;
  public_name: string;
  authoritative_name: string;
  same_identity: boolean;
  public_source: 'src/data/dhParadoxFormalRegistry.ts';
  authoritative_source: 'src/formal/dhAuthoritativeFormalContracts.ts';
}

const FAMILY_RULES: Array<{ key: string; pattern: RegExp }> = [
  { key: 'grelling', pattern: /grelling|heterological/ },
  { key: 'burali', pattern: /burali/ },
  { key: 'curry', pattern: /curry/ },
  { key: 'russell', pattern: /russell/ },
  { key: 'barber', pattern: /barber/ },
  { key: 'zeno-achilles', pattern: /achilles/ },
  { key: 'zeno-arrow', pattern: /\barrow\b/ },
  { key: 'zeno-dichotomy', pattern: /dichotomy/ },
  { key: 'liar', pattern: /liar|epimenides/ },
  { key: 'berry', pattern: /berry/ },
  { key: 'richard', pattern: /richard/ },
  { key: 'cantor', pattern: /cantor/ },
  { key: 'yablo', pattern: /yablo/ },
  { key: 'sorites', pattern: /sorites|\bheap\b/ },
  { key: 'theseus', pattern: /theseus/ },
  { key: 'grandfather', pattern: /grandfather/ },
  { key: 'bootstrap', pattern: /bootstrap/ },
  { key: 'raven', pattern: /raven|hempel/ },
  { key: 'grue', pattern: /grue|goodman/ },
  { key: 'newcomb', pattern: /newcomb/ },
  { key: 'prisoner', pattern: /prisoner/ },
  { key: 'simpson', pattern: /simpson/ },
  { key: 'monty', pattern: /monty/ },
  { key: 'birthday', pattern: /birthday/ },
  { key: 'banach', pattern: /banach/ },
  { key: 'gabriel', pattern: /gabriel|torricelli/ },
  { key: 'olbers', pattern: /olbers/ },
  { key: 'fermi', pattern: /fermi/ },
  { key: 'twin', pattern: /\btwin\b/ },
  { key: 'epr', pattern: /\bepr\b/ },
  { key: 'schrodinger', pattern: /schrodinger|schrödinger/ },
  { key: 'braess', pattern: /braess/ },
  { key: 'byzantine', pattern: /byzantine/ },
  { key: 'two-generals', pattern: /two generals/ },
  { key: 'flp', pattern: /\bflp\b|fischer/ },
  { key: 'unexpected-hanging', pattern: /unexpected hanging|\bhanging\b/ },
  { key: 'petersburg', pattern: /petersburg/ },
  { key: 'condorcet', pattern: /condorcet/ },
  { key: 'allais', pattern: /allais/ },
  { key: 'crocodile', pattern: /crocodile/ },
  { key: 'pigeonhole', pattern: /pigeonhole/ },
  { key: 'collatz', pattern: /collatz/ },
  { key: 'riemann', pattern: /riemann/ },
  { key: 'p-vs-np', pattern: /p vs np|polynomial separation/ },
  { key: 'goldbach', pattern: /goldbach/ },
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

export function dhIdentityRecords(): DhIdentityRecord[] {
  const authoritative = new Map(AUTHORITATIVE_32_DH_CONTRACTS.map((item) => [item.case_id, item.name]));
  if (authoritative.size !== 32) throw new Error(`Authoritative DH corpus must contain 32 ids, found ${authoritative.size}.`);
  return REAL_32_DH_FORMAL_REGISTRY.map((item) => {
    const authoritativeName = authoritative.get(item.case_id);
    if (!authoritativeName) throw new Error(`Authoritative DH corpus has no ${item.case_id}.`);
    const publicKey = paradoxFamilyKey(item.name);
    const authoritativeKey = paradoxFamilyKey(authoritativeName);
    return {
      case_id: item.case_id,
      public_name: item.name,
      authoritative_name: authoritativeName,
      same_identity: publicKey !== null && publicKey === authoritativeKey,
      public_source: 'src/data/dhParadoxFormalRegistry.ts',
      authoritative_source: 'src/formal/dhAuthoritativeFormalContracts.ts',
    };
  });
}

export function dhIdentityConflicts(): DhIdentityRecord[] {
  const records = dhIdentityRecords();
  if (records.length !== 32) throw new Error(`DH identity map must cover 32 records, found ${records.length}.`);
  return records.filter((item) => !item.same_identity);
}

export function dhIdentityById(caseId: string): DhIdentityRecord | undefined {
  return dhIdentityRecords().find((item) => item.case_id === caseId);
}

export function idsForFamily(family: 'curry' | 'grelling' | 'burali'): { public_ids: string[]; authoritative_ids: string[] } {
  const needle = family === 'grelling' ? 'grelling' : family === 'burali' ? 'burali' : 'curry';
  const records = dhIdentityRecords();
  return {
    public_ids: records.filter((item) => normalizeParadoxName(item.public_name).includes(needle)).map((item) => item.case_id),
    authoritative_ids: records.filter((item) => normalizeParadoxName(item.authoritative_name).includes(needle)).map((item) => item.case_id),
  };
}

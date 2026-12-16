import { DH_BOOTSTRAP_PARADOXES } from './DHBootstrapParadoxRegistry';

export interface ParadoxEntity {
  code: string;
  name: string;
  domain: string;
  mechanism: string;
  claim: string;
  canonical_family: string;
  is_duplicate_of?: string;
  verification_status: 'VERIFIED' | 'FAMILY_VARIANT' | 'CLAIM_ONLY' | 'PARTIAL';
  source_references: string[];
}

export class ParadoxRegistry {
  private static instance: ParadoxRegistry | null = null;
  private paradoxes: Map<string, ParadoxEntity> = new Map();

  private constructor() {
    this.bootstrap32Paradoxes();
  }

  public static getInstance(): ParadoxRegistry {
    if (!ParadoxRegistry.instance) {
      ParadoxRegistry.instance = new ParadoxRegistry();
    }
    return ParadoxRegistry.instance;
  }

  private bootstrap32Paradoxes(): void {
    // Live DH identity is the canonical bootstrap list. Retired alternate
    // names are not loaded here; see retiredAlternateDhCatalog.ts.
    for (const item of DH_BOOTSTRAP_PARADOXES) {
      this.paradoxes.set(item.code, {
        code: item.code,
        name: item.name,
        domain: item.domain,
        mechanism: item.mechanism,
        claim: item.claim,
        canonical_family: item.canonical_family,
        is_duplicate_of: item.is_duplicate_of,
        verification_status: item.verification_status,
        source_references: item.source_references,
      });
    }
  }

  public getAllParadoxes(): ParadoxEntity[] {
    return Array.from(this.paradoxes.values());
  }

  public getByCode(code: string): ParadoxEntity | undefined {
    return this.paradoxes.get(code);
  }

  public getStatusBreakdown(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const p of this.paradoxes.values()) {
      counts[p.verification_status] = (counts[p.verification_status] || 0) + 1;
    }
    return counts;
  }
}

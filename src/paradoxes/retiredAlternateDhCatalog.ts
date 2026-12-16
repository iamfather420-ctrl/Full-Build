/**
 * Provenance for the retired alternate DH list that reused DH-P-001..032.
 * Source: src/data/dhParadoxFormalRegistry.ts before 9f52e15, and the
 * previous ParadoxRegistry bootstrap. These rows are not live paradoxes.
 * They are not returned by ParadoxRegistry and they do not change the
 * 88 DFRL + 32 DH count.
 */
export type RetiredDhClass =
  | 'CANONICAL_ALIAS'
  | 'DISTINCT_PARADOX_CANDIDATE'
  | 'THEOREM_OR_CONJECTURE';

export interface RetiredDhEntry {
  source_case_id: string;
  source_name: string;
  classification: RetiredDhClass;
  canonical_case_id: string | null;
  admitted_to_live_corpus: false;
  reason: string;
}

export const RETIRED_ALTERNATE_DH_CATALOG: readonly RetiredDhEntry[] = [
  { source_case_id: 'DH-P-001', source_name: "Zeno's Achilles and the Tortoise", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-001', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Achilles and the Tortoise.' },
  { source_case_id: 'DH-P-002', source_name: "Russell's Paradox (Naive Comprehension)", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-002', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Russell Set Paradox.' },
  { source_case_id: 'DH-P-003', source_name: 'Barber Paradox', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-003', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Barber Paradox.' },
  { source_case_id: 'DH-P-004', source_name: 'Liar Paradox (Epimenides)', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-004', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Liar Paradox.' },
  { source_case_id: 'DH-P-005', source_name: "Curry's Paradox", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-006', admitted_to_live_corpus: false, reason: 'Curry is canonical DH-P-006. This source id collided with Grelling-Nelson.' },
  { source_case_id: 'DH-P-006', source_name: 'Burali-Forti Paradox', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-009', admitted_to_live_corpus: false, reason: 'Burali-Forti is canonical DH-P-009. This source id collided with Curry.' },
  { source_case_id: 'DH-P-007', source_name: "Cantor's Paradox (Universal Cardinal)", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-010', admitted_to_live_corpus: false, reason: 'Cantor is canonical DH-P-010. This source id collided with Berry.' },
  { source_case_id: 'DH-P-008', source_name: 'Berry Paradox (Least Unnameable Integer)', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-007', admitted_to_live_corpus: false, reason: 'Berry is canonical DH-P-007. This source id collided with Richard, who is absent from the alternate list.' },
  { source_case_id: 'DH-P-009', source_name: 'Grelling-Nelson (Heterological Paradox)', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-005', admitted_to_live_corpus: false, reason: 'Grelling-Nelson is canonical DH-P-005. This source id collided with Burali-Forti.' },
  { source_case_id: 'DH-P-010', source_name: "Yablo's Paradox", classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not one of the canonical 32. Not admitted without its own non-colliding id and a verified formalization.' },
  { source_case_id: 'DH-P-011', source_name: "Zeno's Dichotomy (Runner at the Track)", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-030', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Zeno Dichotomy Paradox.' },
  { source_case_id: 'DH-P-012', source_name: "Zeno's Arrow Paradox", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-029', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Zeno Arrow Paradox.' },
  { source_case_id: 'DH-P-013', source_name: 'Ship of Theseus', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-012', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Ship of Theseus.' },
  { source_case_id: 'DH-P-014', source_name: 'Sorites Paradox (Heap of Sand)', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-011', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Sorites Paradox.' },
  { source_case_id: 'DH-P-015', source_name: 'Two Generals Problem', classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not one of the canonical 32. Not admitted.' },
  { source_case_id: 'DH-P-016', source_name: 'FLP Impossibility (Fischer-Lynch-Paterson)', classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Impossibility result, not one of the canonical 32. Not admitted.' },
  { source_case_id: 'DH-P-017', source_name: 'Banach-Tarski Paradox', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-022', admitted_to_live_corpus: false, reason: 'Banach-Tarski is canonical DH-P-022. This source id collided with Newcomb.' },
  { source_case_id: 'DH-P-018', source_name: 'Grandfather Paradox (Closed Timelike Curves)', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-013', admitted_to_live_corpus: false, reason: 'Grandfather is canonical DH-P-013.' },
  { source_case_id: 'DH-P-019', source_name: "Simpson's Paradox", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-019', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Simpson Paradox.' },
  { source_case_id: 'DH-P-020', source_name: 'Monty Hall Problem', classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-020', admitted_to_live_corpus: false, reason: 'Same paradox as canonical Monty Hall Problem.' },
  { source_case_id: 'DH-P-021', source_name: "Newcomb's Paradox", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-017', admitted_to_live_corpus: false, reason: 'Newcomb is canonical DH-P-017.' },
  { source_case_id: 'DH-P-022', source_name: 'Unexpected Hanging Paradox', classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not one of the canonical 32. Not admitted.' },
  { source_case_id: 'DH-P-023', source_name: 'St. Petersburg Paradox', classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not one of the canonical 32. Not admitted.' },
  { source_case_id: 'DH-P-024', source_name: "Braess's Paradox", classification: 'CANONICAL_ALIAS', canonical_case_id: 'DH-P-031', admitted_to_live_corpus: false, reason: 'Braess is canonical DH-P-031.' },
  { source_case_id: 'DH-P-025', source_name: 'Condorcet Voting Paradox', classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not one of the canonical 32. Not admitted.' },
  { source_case_id: 'DH-P-026', source_name: 'Allais Paradox', classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not one of the canonical 32. Not admitted.' },
  { source_case_id: 'DH-P-027', source_name: 'Crocodile Paradox', classification: 'DISTINCT_PARADOX_CANDIDATE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not one of the canonical 32. Not admitted.' },
  { source_case_id: 'DH-P-028', source_name: 'Pigeonhole Collision Theorem', classification: 'THEOREM_OR_CONJECTURE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Combinatorial theorem, not a canonical DH paradox.' },
  { source_case_id: 'DH-P-029', source_name: 'Collatz Conjecture Convergence Bound', classification: 'THEOREM_OR_CONJECTURE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'A bounded Collatz check is not a proof of the Collatz conjecture and is not a canonical DH paradox.' },
  { source_case_id: 'DH-P-030', source_name: 'Riemann Hypothesis Non-Trivial Zero Alignment', classification: 'THEOREM_OR_CONJECTURE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Not a proof of the Riemann Hypothesis and not a canonical DH paradox.' },
  { source_case_id: 'DH-P-031', source_name: 'P vs NP Polynomial Separation Hypothesis', classification: 'THEOREM_OR_CONJECTURE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'Comparing polynomial bounds is not a proof that P != NP.' },
  { source_case_id: 'DH-P-032', source_name: 'Goldbach Bounded Prime Decomposition', classification: 'THEOREM_OR_CONJECTURE', canonical_case_id: null, admitted_to_live_corpus: false, reason: 'A bounded Goldbach check is not a proof of Goldbach and is not a canonical DH paradox.' },
];

export function retiredDhByClass(classification: RetiredDhClass): RetiredDhEntry[] {
  return RETIRED_ALTERNATE_DH_CATALOG.filter((item) => item.classification === classification);
}

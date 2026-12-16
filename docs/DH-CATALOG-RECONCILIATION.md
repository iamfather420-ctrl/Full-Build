# DH Catalog Reconciliation

Status: source-backed identity audit; no live catalog renumbering or runtime activation.

## Decision

The canonical original DH set is the 32 records in `src/paradoxes/DHBootstrapParadoxRegistry.ts`, independently matching the original `Solvexb2b/Proofs/src/paradoxes/ParadoxRegistry.ts` bootstrap source.

`src/formal/dhAuthoritativeFormalContracts.ts` is intended to formalize that same original set. Its names and IDs align with the bootstrap source (for example DH-P-005 Grelling-Nelson, DH-P-006 Curry, DH-P-009 Burali-Forti). This is the correct identity sequence.

The alternate `src/data/dhParadoxFormalRegistry.ts` is not a second independent set of 32. It reuses the same ID range for a mixed list containing aliases/overlaps, additional candidates, and non-paradox mathematical problems. It must not be added to the count as 32 extra DHs.

## Canonical original DH-P-001..DH-P-032

| ID | Canonical name |
|---|---|
| DH-P-001 | Achilles and the Tortoise |
| DH-P-002 | Russell Set Paradox |
| DH-P-003 | Barber Paradox |
| DH-P-004 | Liar Paradox |
| DH-P-005 | Grelling-Nelson Paradox |
| DH-P-006 | Curry Paradox |
| DH-P-007 | Berry Paradox |
| DH-P-008 | Richard Paradox |
| DH-P-009 | Burali-Forti Paradox |
| DH-P-010 | Cantor Paradox |
| DH-P-011 | Sorites Paradox |
| DH-P-012 | Ship of Theseus |
| DH-P-013 | Grandfather Paradox |
| DH-P-014 | Bootstrap Paradox |
| DH-P-015 | Raven Paradox (Hempel) |
| DH-P-016 | Goodman New Riddle of Induction (Grue) |
| DH-P-017 | Newcomb Problem |
| DH-P-018 | Prisoner's Dilemma |
| DH-P-019 | Simpson Paradox |
| DH-P-020 | Monty Hall Problem |
| DH-P-021 | Birthday Paradox |
| DH-P-022 | Banach-Tarski Paradox |
| DH-P-023 | Gabriel Horn (Torricelli Trumpet) |
| DH-P-024 | Olbers Paradox |
| DH-P-025 | Fermi Paradox |
| DH-P-026 | Twin Paradox |
| DH-P-027 | EPR Paradox |
| DH-P-028 | Schrodinger Cat Paradox |
| DH-P-029 | Zeno Arrow Paradox |
| DH-P-030 | Zeno Dichotomy Paradox |
| DH-P-031 | Braess Paradox |
| DH-P-032 | Byzantine Generals Paradox |

## Alternate registry: overlap and genuinely new candidates

The alternate registry's following entries refer to identities already present in the canonical 32 and must be treated as aliases/duplicate references, not extra DHs:

- Achilles and the Tortoise; Russell; Barber; Liar; Curry; Burali-Forti; Cantor; Berry; Grelling-Nelson; Zeno Dichotomy; Zeno Arrow; Ship of Theseus; Sorites; Banach-Tarski; Grandfather; Simpson; Monty Hall; Newcomb; Braess.

Names with a potentially distinct subject not present in the canonical 32 (candidate additions requiring their own stable IDs, source review, and valid problem-specific formal contracts):

1. Yablo's Paradox
2. Two Generals Problem
3. FLP Impossibility
4. Unexpected Hanging Paradox
5. St. Petersburg Paradox
6. Condorcet Voting Paradox
7. Allais Paradox
8. Crocodile Paradox

These eight are candidates, not yet accepted into the live DH corpus. Their formalizations must be independently checked for semantic fidelity, non-vacuity, and correct solver result before admission.

## Entries not to count as DH paradoxes on the current evidence

- Pigeonhole Collision Theorem: a theorem/principle, not itself a paradox. It can be a useful reasoning rule or formal capability.
- Collatz Conjecture Convergence Bound: an open conjecture/problem; a bounded trajectory check is not a proof of the general conjecture.
- Riemann Hypothesis Non-Trivial Zero Alignment: an open conjecture; reflection symmetry alone does not prove the Riemann Hypothesis.
- P vs NP Polynomial Separation Hypothesis: an open complexity question; comparing n^2 and n^3 does not establish P != NP.
- Goldbach Bounded Prime Decomposition: a bounded instance of an additive number theory conjecture, not a paradox.

## Count and admission rule

- Canonical, source-grounded DH records: **32**.
- Distinct additional paradox candidates identified in the alternate list: **8**, pending formal review.
- Alternate-list theorem/conjecture/problem entries excluded from the DH paradox count: **5**.
- The remaining alternate-list entries are overlaps/aliases, not new records.

Therefore the evidence currently supports **32 canonical DHs**, with **8 additional candidates** to validate. It does not support 64 distinct DH paradoxes. If all eight candidates pass review, the justified total would be 40, not 64.

## Required implementation work

1. Treat `DHBootstrapParadoxRegistry.ts` as the canonical identity authority for the original 32.
2. Ensure `dhAuthoritativeFormalContracts.ts` matches those exact IDs and identities.
3. Do not infer identity from matching numeric IDs across registries.
4. Give each accepted candidate a new, non-colliding ID in a separate extension range (for example `DH-X-001` onward); do not overwrite DH-P-001..032.
5. Preserve alternate source IDs and names as provenance/aliases.
6. Validate each candidate's formal contract against its actual mathematical statement; reject tautological, bounded-as-general, or axiom-assumed "proofs".
7. Do not change the runtime's 120-record count until candidate admission and every consumer migration are tested.
8. Daisy remains inactive. No deployment, merge to main, or activation is authorized by this audit.

## Source files

- `src/paradoxes/DHBootstrapParadoxRegistry.ts`
- `src/formal/dhAuthoritativeFormalContracts.ts`
- `src/data/dhParadoxFormalRegistry.ts`
- `src/formal/DhCanonicalIdentity.ts`
- Original source: `https://github.com/Solvexb2b/Proofs/blob/main/src/paradoxes/ParadoxRegistry.ts`

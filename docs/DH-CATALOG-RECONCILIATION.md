# DH Catalog Reconciliation

Status: implemented on `feat/daisy-corpus-acquisition-20261215`. Canonical ids were not renumbered. Daisy remains inactive. This document is not a solver receipt; the receipt is `src/paradoxes/DhCatalogAuthority.test.ts`.

## Decision

The canonical DH set is the 32 records in `src/paradoxes/DHBootstrapParadoxRegistry.ts`. Those names and ids match `Solvexb2b/Proofs` `src/paradoxes/ParadoxRegistry.ts`. The source spells the eighteenth record `Prisoner Dilemma`, without an apostrophe. That spelling is preserved.

`src/formal/dhAuthoritativeFormalContracts.ts` uses the same 32 ids and the same names. It is not a second catalog.

The historical file `src/data/dhParadoxFormalRegistry.ts` at commit `d2b2ca28` reused DH-P-001..032 for a different list. That file is not restored as a competing registry. Its 32 rows are preserved as provenance in `src/paradoxes/dhAlternateProvenance.ts`. A historical id is never resolved as the canonical paradox.

`src/paradoxes/DhCatalogAuthority.ts` is the identity authority.

## Canonical DH-P-001..DH-P-032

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
| DH-P-018 | Prisoner Dilemma |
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

## What the canonical SMT actually does

Every canonical script was executed with Z3. Matching `expected_result` is not a proof of the real-world claim. `proves_real_world_claim` is false for all 32.

Faithful skeletons, still not full proofs: Russell, Barber, Liar, Grelling-Nelson, Curry, Ship of Theseus, Grandfather, Bootstrap, Raven, Olbers, Fermi, Zeno Arrow.

Bounded or hardcoded instances: Achilles (speeds 10 and 1, lead 9), Prisoner Dilemma, Monty Hall, Birthday, Twin, EPR, Byzantine (only n=3, m=1).

Planted contradictions or missing definitions: Berry, Richard, Burali-Forti, Cantor, Grue, Newcomb, Banach-Tarski, Gabriel Horn, Schrodinger, Zeno Dichotomy.

SAT witnesses that do not derive the paradox: Simpson (totals are independent reals) and Braess (latencies 1.5 and 2.0 are constants).

The wasm solver's `unsatCore()` returned an empty core for a named-assertion encoding loaded through `fromString`. No unsat core is claimed.

## Alternate list

19 rows are aliases of the canonical 32, including the id swaps: historical DH-P-005 is Curry (canonical DH-P-006), historical DH-P-006 is Burali-Forti (canonical DH-P-009), historical DH-P-009 is Grelling-Nelson (canonical DH-P-005).

6 distinct paradox candidates were not admitted:

| Historical id | Name | Why it was not admitted |
|---|---|---|
| DH-P-010 | Yablo | Three-sentence prefix, not the infinite paradox. |
| DH-P-015 | Two Generals | Message loss and mutual attack are both asserted. |
| DH-P-016 | FLP | Bivalence is defined to contradict a decision. Not FLP. |
| DH-P-022 | Unexpected Hanging | The induction result is assumed, then contradicted. |
| DH-P-023 | St. Petersburg | Expected utility is hardcoded as 2 and also above 1000. |
| DH-P-025 | Condorcet | Transitivity is assumed and a cycle is planted. Voting is absent. |

5 rows are not paradoxes:

| Historical id | Name | Class |
|---|---|---|
| DH-P-028 | Pigeonhole | One 4-into-3 theorem instance. |
| DH-P-029 | Collatz | Hardcoded trajectory that also denies its own last value. Not the conjecture. |
| DH-P-030 | Riemann | `sigma = 1 - sigma` forces 1/2. Not the hypothesis. |
| DH-P-031 | P vs NP | `n^2 < n^3` for n>10. Not a separation proof. |
| DH-P-032 | Goldbach | Even 14 only, with no primality check. |

## Admitted additions

Two alternate scripts are faithful formal skeletons and are admitted under new ids. They are not aliases and they are not part of the 88 DFRL + 32 DH solving runner.

| Extension | Source name | Proves | Does not prove |
|---|---|---|---|
| DH-X-001 | Crocodile Paradox | The contradictory prediction case has no boolean value. | A general theory of promises. |
| DH-X-002 | Allais Paradox | The stated linear-utility inequalities cannot both hold. | That observed Allais choices are impossible. |

Counted paradox identities: 34 = 32 canonical + 2 extensions. Live solving corpus: 120. Not 64.

## Activation

`activation_authorized` is false. `brain_activation_gate` is INACTIVE. No merge to main and no deployment is authorized by this catalog.

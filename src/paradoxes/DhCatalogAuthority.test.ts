import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTHORITATIVE_32_DH_CONTRACTS } from '../formal/dhAuthoritativeFormalContracts';
import { buildParadoxTopology } from '../brain/ParadoxNodeTopology';
import { DH_BOOTSTRAP_PARADOXES } from './DHBootstrapParadoxRegistry';
import { ALTERNATE_DH_PROVENANCE } from './dhAlternateProvenance';
import {
  admittedDhExtensions,
  alternateProvenance,
  canonicalFormalAudit,
  dhCatalogCensus,
  lookupCanonicalDh,
  lookupDhExtension,
  runDhSolverAudit,
} from './DhCatalogAuthority';

const CANONICAL_NAMES = [
  'Achilles and the Tortoise',
  'Russell Set Paradox',
  'Barber Paradox',
  'Liar Paradox',
  'Grelling-Nelson Paradox',
  'Curry Paradox',
  'Berry Paradox',
  'Richard Paradox',
  'Burali-Forti Paradox',
  'Cantor Paradox',
  'Sorites Paradox',
  'Ship of Theseus',
  'Grandfather Paradox',
  'Bootstrap Paradox',
  'Raven Paradox (Hempel)',
  'Goodman New Riddle of Induction (Grue)',
  'Newcomb Problem',
  'Prisoner Dilemma',
  'Simpson Paradox',
  'Monty Hall Problem',
  'Birthday Paradox',
  'Banach-Tarski Paradox',
  'Gabriel Horn (Torricelli Trumpet)',
  'Olbers Paradox',
  'Fermi Paradox',
  'Twin Paradox',
  'EPR Paradox',
  'Schrodinger Cat Paradox',
  'Zeno Arrow Paradox',
  'Zeno Dichotomy Paradox',
  'Braess Paradox',
  'Byzantine Generals Paradox',
];

test('the canonical 32 identities stay on their original ids', () => {
  assert.deepEqual(DH_BOOTSTRAP_PARADOXES.map((item) => item.name), CANONICAL_NAMES);
  assert.deepEqual(DH_BOOTSTRAP_PARADOXES.map((item) => item.code), CANONICAL_NAMES.map((_, index) => `DH-P-${String(index + 1).padStart(3, '0')}`));
  assert.equal(lookupCanonicalDh('DH-P-006')?.name, 'Curry Paradox');
  assert.equal(lookupCanonicalDh('DH-P-005')?.name, 'Grelling-Nelson Paradox');
  assert.equal(lookupCanonicalDh('DH-P-009')?.name, 'Burali-Forti Paradox');
  assert.equal(lookupCanonicalDh('DH-P-008')?.name, 'Richard Paradox');
  const audit = canonicalFormalAudit();
  assert.equal(audit.length, 32);
  assert.equal(audit.every((item) => item.proves_real_world_claim === false), true);
  assert.equal(new Set(audit.map((item) => item.case_id)).size, 32);
});

test('historical alternate ids are aliases or rejected material, not a second canonical 32', () => {
  assert.equal(ALTERNATE_DH_PROVENANCE.length, 32);
  const burali = alternateProvenance('DH-P-006');
  assert.equal(burali?.name, 'Burali-Forti Paradox');
  assert.equal(burali?.kind, 'ALIAS');
  assert.equal(burali?.canonical_id, 'DH-P-009');
  assert.notEqual(lookupCanonicalDh('DH-P-006')?.name, burali?.name);
  const curry = alternateProvenance('DH-P-005');
  assert.equal(curry?.canonical_id, 'DH-P-006');
  assert.equal(curry?.name, "Curry's Paradox");
  const census = dhCatalogCensus();
  assert.equal(census.canonical_dh, 32);
  assert.equal(census.alias_references, 19);
  assert.equal(census.distinct_not_admitted, 6);
  assert.equal(census.theorems_and_conjectures, 5);
  assert.equal(census.admitted_extensions, 2);
  assert.equal(census.counted_paradox_identities, 34);
  assert.equal(census.alias_references + census.distinct_not_admitted + census.theorems_and_conjectures + census.admitted_extensions, 32);
  assert.equal(census.live_solving_corpus, 120);
  assert.equal(census.extensions_inside_live_solving_corpus, false);
  assert.equal(census.activation_authorized, false);
  assert.equal(census.unsat_core_available, false);
});

test('only the crocodile and Allais skeletons are admitted, under DH-X ids', () => {
  const admitted = admittedDhExtensions().map((item) => [item.extension_id, item.name]);
  admitted.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  assert.deepEqual(admitted, [
    ['DH-X-001', 'Crocodile Paradox'],
    ['DH-X-002', 'Allais Paradox'],
  ]);
  assert.equal(lookupDhExtension('DH-X-001')?.name, 'Crocodile Paradox');
  assert.equal(lookupDhExtension('DH-X-002')?.name, 'Allais Paradox');
  assert.equal(lookupDhExtension('DH-X-001')?.does_not_prove.includes('full promise'), true);
  assert.equal(alternateProvenance('DH-P-010')?.kind, 'DISTINCT_NOT_ADMITTED');
  assert.equal(alternateProvenance('DH-P-023')?.formal_status, 'HARDCODED_CONSTANT');
  assert.equal(alternateProvenance('DH-P-029')?.kind, 'THEOREM_OR_CONJECTURE');
  assert.equal(alternateProvenance('DH-P-030')?.kind, 'THEOREM_OR_CONJECTURE');
  assert.equal(alternateProvenance('DH-P-031')?.kind, 'THEOREM_OR_CONJECTURE');
  assert.equal(alternateProvenance('DH-P-028')?.kind, 'THEOREM_OR_CONJECTURE');
  const ids = new Set([
    ...DH_BOOTSTRAP_PARADOXES.map((item) => item.code),
    ...admittedDhExtensions().map((item) => item.extension_id),
  ]);
  assert.equal(ids.size, 34);
});

test('stored scripts that do not represent the claim are marked, including canonical contracts', () => {
  const byId = new Map(AUTHORITATIVE_32_DH_CONTRACTS.map((item) => [item.case_id, item.z3_smt_assertion]));
  const audit = new Map(canonicalFormalAudit().map((item) => [item.case_id, item]));
  assert.match(byId.get('DH-P-001') ?? '', /10\.0/);
  assert.equal(audit.get('DH-P-001')?.formal_class, 'BOUNDED_NUMERIC_INSTANCE');
  assert.match(byId.get('DH-P-007') ?? '', /\(>= KN desc_len\)/);
  assert.match(byId.get('DH-P-007') ?? '', /\(< KN desc_len\)/);
  assert.equal(audit.get('DH-P-007')?.formal_class, 'PLANTED_CONTRADICTION');
  assert.equal(audit.get('DH-P-019')?.expected_result, 'sat');
  assert.equal(audit.get('DH-P-031')?.expected_result, 'sat');
  assert.match(alternateProvenance('DH-P-023')?.smt ?? '', /\(= eu 2\.0\)/);
  assert.match(alternateProvenance('DH-P-029')?.smt ?? '', /\(= s8 1\)/);
  assert.match(alternateProvenance('DH-P-029')?.smt ?? '', /\(not \(= s8 1\)\)/);
  assert.match(alternateProvenance('DH-P-030')?.smt ?? '', /sigma/);
  assert.match(alternateProvenance('DH-P-031')?.smt ?? '', /T_poly/);
  assert.match(alternateProvenance('DH-P-032')?.smt ?? '', /\(= E 14\)/);
});

test('the live solving corpus stays 88 DFRL plus 32 canonical DH and inactive', () => {
  const topology = buildParadoxTopology();
  assert.equal(topology.paradox_count, 120);
  assert.equal(topology.dfrl_count, 88);
  assert.equal(topology.dh_count, 32);
  assert.equal(topology.activation_authorized, false);
  assert.equal(topology.brain_activation_gate, 'INACTIVE');
  assert.equal(topology.paradoxes.some((item) => item.id.startsWith('DH-X-')), false);
});

test('Z3 receipts match the stored status and do not count as real-world proofs', async () => {
  const receipts = await runDhSolverAudit();
  assert.equal(receipts.length, 64);
  const failed = receipts.filter((item) => !item.matches_expected || item.solver_result === 'error');
  assert.deepEqual(failed.map((item) => `${item.id}:${item.solver_result}`), []);
  for (const receipt of receipts) {
    assert.equal(receipt.proves_real_world_claim, false);
    assert.equal(receipt.unsat_core, null);
    assert.match(receipt.certificate_sha256, /^[a-f0-9]{64}$/);
  }
  const simpson = receipts.find((item) => item.registry === 'canonical' && item.id === 'DH-P-019');
  const braess = receipts.find((item) => item.registry === 'canonical' && item.id === 'DH-P-031');
  assert.equal(simpson?.solver_result, 'sat');
  assert.equal(braess?.solver_result, 'sat');
  assert.ok(simpson?.witness);
  const crocodile = receipts.find((item) => item.id === 'DH-X-001');
  const allais = receipts.find((item) => item.id === 'DH-X-002');
  assert.equal(crocodile?.solver_result, 'unsat');
  assert.equal(allais?.solver_result, 'unsat');
});
